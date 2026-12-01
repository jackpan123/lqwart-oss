/**
 * Settlement library (ADR 0002 §2.2/§2.5) — the only code path that touches
 * money. Every mutation is a guarded transaction (ADR 0003 §2.2: D1 guarded
 * batch -> PG interactive transaction, statements unchanged): the CAS
 * carries the state predicate, every dependent statement embeds a gate on
 * the post-CAS state (or on THIS unit's entry row), and
 * UNIQUE(reservation_id, entry_type) makes each financial effect
 * exactly-once. Overdraw races abort the whole transaction via
 * trg_credit_grant_overdraw and are retried on a fresh snapshot.
 *
 * §9.4 rules implemented here:
 *  - release: pre-dispatch/terminal-failure hold release (no charge)
 *  - capture: FIFO grant drain on authoritative success, never before
 */
import { and, asc, eq, gt, isNull, or, sql } from 'drizzle-orm';

import * as schema from '@/config/db/schema.postgres';
import { getUuid } from '@/shared/lib/hash';

import type { KernelDb } from './accept';
import { notifyKernelCommit } from './commit-listener';
import { transitionJobQuery, type JobState } from './state';

export async function releaseReservation(
  db: KernelDb,
  reservationId: string
): Promise<void> {
  // D1 batch -> PG transaction (ADR 0003 §2.2): same statement pair, one
  // atomic unit; the entry insert stays gated on the post-CAS state.
  await db.transaction(async (tx) => {
    const [casQuery, entryQuery] = releaseQueries(tx, reservationId);
    await casQuery;
    await entryQuery;
  });
}

/**
 * Terminal failure settlement: job CAS -> FAILED + hold release in ONE
 * transaction. Safe when the job CAS loses (e.g. already CANCELED): the
 * release pair is independently idempotent and a canceled job's hold must
 * release too.
 */
export async function settleFailure(
  db: KernelDb,
  opts: {
    jobId: string;
    reservationId: string | null;
    from: JobState;
    /** Terminal target; EXPIRED covers never-runnable / TTL cases (§9.2). */
    to?: 'FAILED' | 'EXPIRED';
    errorCode: string;
    errorMessage?: string;
  }
): Promise<void> {
  // Deliberately NO rowCount assert on the job CAS: per the contract above,
  // a lost job CAS (e.g. already CANCELED) must NOT abort the release pair —
  // the guarded-batch composition carries over unchanged into the
  // transaction.
  await db.transaction(async (tx) => {
    await transitionJobQuery(tx, opts.jobId, opts.from, opts.to ?? 'FAILED', {
      errorCode: opts.errorCode,
      errorMessage: opts.errorMessage?.slice(0, 500),
    });
    if (!opts.reservationId) return;
    const [casQuery, entryQuery] = releaseQueries(tx, opts.reservationId);
    await casQuery;
    await entryQuery;
  });
  // Post-commit, fire-and-forget (commit-listener.ts). A lost CAS makes this
  // a harmless extra signal: the client only re-reads.
  notifyKernelCommit({ type: 'job.settled', jobId: opts.jobId });
}

export type SettleSuccessResult =
  | 'captured'
  | 'already-settled'
  | 'job-not-running';

/**
 * Authoritative-success settlement: ONE transaction chains
 *   job RUNNING->SUCCEEDED
 *   -> reservation HELD->CAPTURED (gated on job SUCCEEDED)
 *   -> capture entry (gated on reservation CAPTURED; OR IGNORE dedup)
 *   -> per-grant FIFO drains (each gated on THIS batch's entry row id, so a
 *      replay whose entry insert deduped can never double-drain)
 * Grants that expired mid-flight reduce coverage; the shortfall is recorded
 * in the entry detail (user keeps the output — §9.4: no refund after
 * authoritative success; the gap is platform loss, not a user debt).
 */
export async function settleSuccess(
  db: KernelDb,
  opts: {
    jobId: string;
    reservationId: string;
    /** 记账主体(团队工作区第二期):缺省 user;组织单只从组织池核销。 */
    ownerType?: 'user' | 'organization';
    ownerId: string;
    credits: number;
    /** RUNNING for the live lane; RECONCILING for reconciler repairs. */
    from?: 'RUNNING' | 'RECONCILING';
  }
): Promise<SettleSuccessResult> {
  const fromState = opts.from ?? 'RUNNING';
  for (let attempt = 0; attempt < 3; attempt++) {
    const [reservation] = await db
      .select({ state: schema.creditReservation.state })
      .from(schema.creditReservation)
      .where(eq(schema.creditReservation.id, opts.reservationId));
    if (!reservation)
      throw new Error(`reservation ${opts.reservationId} missing`);
    if (reservation.state === 'CAPTURED') return 'already-settled';
    if (reservation.state !== 'HELD') return 'already-settled';

    const [jobRow] = await db
      .select({ state: schema.job.state })
      .from(schema.job)
      .where(eq(schema.job.id, opts.jobId));
    if (!jobRow || jobRow.state !== fromState) return 'job-not-running';

    // FIFO snapshot: soonest-expiring first, never-expiring last (matches
    // the legacy consumeCredits ordering).
    const now = Date.now();
    const grants = await db
      .select({
        id: schema.credit.id,
        remainingCredits: schema.credit.remainingCredits,
      })
      .from(schema.credit)
      .where(
        and(
          eq(schema.credit.ownerType, opts.ownerType ?? 'user'),
          eq(schema.credit.ownerId, opts.ownerId),
          eq(schema.credit.transactionType, 'grant'),
          eq(schema.credit.status, 'active'),
          gt(schema.credit.remainingCredits, 0),
          // PG dialect: drizzle operators (not a raw epoch-ms param) so the
          // Date goes through the column's timestamp mapper — credit.expires_at
          // is timestamp WITHOUT time zone, stored as UTC wall time.
          or(
            isNull(schema.credit.expiresAt),
            gt(schema.credit.expiresAt, new Date(now))
          )
        )
      )
      .orderBy(
        sql`${schema.credit.expiresAt} IS NULL`,
        asc(schema.credit.expiresAt),
        asc(schema.credit.createdAt)
      );

    const drains: { grantId: string; credits: number }[] = [];
    let remaining = opts.credits;
    for (const grant of grants) {
      if (remaining <= 0) break;
      const take = Math.min(grant.remainingCredits, remaining);
      drains.push({ grantId: grant.id, credits: take });
      remaining -= take;
    }

    const entryId = getUuid();
    const entryGate = sql`EXISTS (SELECT 1 FROM credit_reservation_entry WHERE id = ${entryId})`;

    try {
      // D1 batch -> PG transaction (ADR 0003 §2.2): identical statement
      // chain, executed sequentially inside one transaction. Each dependent
      // statement keeps its gate on the post-CAS state (or on THIS unit's
      // entry row), so a lost job CAS makes the whole unit a no-op — the
      // caller detects that from the post-read below, exactly as before.
      // trg_credit_grant_overdraw RAISEs on a stale-snapshot drain and the
      // transaction rolls back atomically.
      await db.transaction(async (tx) => {
        await transitionJobQuery(tx, opts.jobId, fromState, 'SUCCEEDED');
        await tx
          .update(schema.creditReservation)
          .set({ state: 'CAPTURED', updatedAt: new Date() })
          .where(
            and(
              eq(schema.creditReservation.id, opts.reservationId),
              eq(schema.creditReservation.state, 'HELD'),
              sql`EXISTS (SELECT 1 FROM job WHERE id = ${opts.jobId} AND state = 'SUCCEEDED')`
            )
          );
        await captureEntryQuery(tx, opts.reservationId, entryId, {
          drains,
          shortfall: remaining,
        });
        for (const { grantId, credits } of drains) {
          await tx
            .update(schema.credit)
            .set({
              remainingCredits: sql`${schema.credit.remainingCredits} - ${credits}`,
              updatedAt: new Date(),
            })
            .where(and(eq(schema.credit.id, grantId), entryGate));
        }
      });
    } catch (error) {
      if (/GRANT_OVERDRAWN/.test(chain(error)) && attempt < 2) continue;
      throw error;
    }

    const [after] = await db
      .select({ state: schema.creditReservation.state })
      .from(schema.creditReservation)
      .where(eq(schema.creditReservation.id, opts.reservationId));
    if (after?.state !== 'CAPTURED') return 'already-settled';
    // Post-commit, fire-and-forget (commit-listener.ts).
    notifyKernelCommit({ type: 'job.settled', jobId: opts.jobId });
    return 'captured';
  }
  throw new Error('settleSuccess: overdraw retries exhausted');
}

/** CAS HELD->RELEASED + gated release entry, as reusable transaction items. */
function releaseQueries(db: KernelDb, reservationId: string) {
  return [
    db
      .update(schema.creditReservation)
      .set({ state: 'RELEASED', updatedAt: new Date() })
      .where(
        and(
          eq(schema.creditReservation.id, reservationId),
          eq(schema.creditReservation.state, 'HELD')
        )
      ),
    entryQuery(db, reservationId, getUuid(), 'release', 'RELEASED', null),
  ] as const;
}

function captureEntryQuery(
  db: KernelDb,
  reservationId: string,
  entryId: string,
  detail: unknown
) {
  return entryQuery(
    db,
    reservationId,
    entryId,
    'capture',
    'CAPTURED',
    JSON.stringify(detail)
  );
}

/**
 * Guarded entry insert: only where the reservation now reads the expected
 * post-CAS state; ON CONFLICT DO NOTHING dedups replays under
 * UNIQUE(reservation_id, entry_type).
 */
function entryQuery(
  db: KernelDb,
  reservationId: string,
  entryId: string,
  entryType: 'release' | 'capture',
  gateState: 'RELEASED' | 'CAPTURED',
  detail: string | null
) {
  return db
    .insert(schema.creditReservationEntry)
    .select(
      db
        .select({
          id: sql<string>`${entryId}`.as('id'),
          reservationId: schema.creditReservation.id,
          entryType: sql<string>`${entryType}`.as('entry_type'),
          credits: schema.creditReservation.credits,
          detail: sql<string | null>`${detail}`.as('detail'),
          // PG dialect: to_timestamp() types the parameter unambiguously for
          // the timestamptz column (a bare epoch-ms param would not coerce
          // inside INSERT ... SELECT).
          createdAt: sql<Date>`to_timestamp(${Date.now()} / 1000.0)`.as(
            'created_at'
          ),
        })
        .from(schema.creditReservation)
        .where(
          and(
            eq(schema.creditReservation.id, reservationId),
            eq(schema.creditReservation.state, gateState)
          )
        )
    )
    .onConflictDoNothing();
}

function chain(error: unknown): string {
  const parts: string[] = [];
  let current: unknown = error;
  while (current instanceof Error) {
    parts.push(current.message);
    current = current.cause;
  }
  return parts.join(' | ');
}
