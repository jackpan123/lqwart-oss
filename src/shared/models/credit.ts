import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  inArray,
  isNull,
  lt,
  ne,
  or,
  sum,
} from 'drizzle-orm';

import { db } from '@/core/db';
import {
  canonicalModel,
  credit,
  creditReservation,
  job,
} from '@/config/db/schema';
import type {
  CreditLedgerEntry,
  CreditSummary,
  ReservationView,
} from '@/shared/contracts/credits';
import { getSnowId, getUuid } from '@/shared/lib/hash';

import { getAllConfigs } from './config';
import { appendUserToResult, User } from './user';

export type Credit = typeof credit.$inferSelect & {
  user?: User;
};
/**
 * 记账主体(2026-09-14 团队工作区第二期):Personal = ('user', userId),
 * 工作区 = ('organization', organization.id)。credit / credit_reservation /
 * job / media_asset 四表同一对列。
 */
export type CreditOwner = {
  ownerType: 'user' | 'organization';
  ownerId: string;
};
/** 读接口兼容:传 userId 字符串 = 个人账本;传 CreditOwner = 指定主体。 */
export type CreditOwnerLike = string | CreditOwner;

export function ownerOf(owner: CreditOwnerLike): CreditOwner {
  return typeof owner === 'string'
    ? { ownerType: 'user', ownerId: owner }
    : owner;
}

export function userOwner(userId: string): CreditOwner {
  return { ownerType: 'user', ownerId: userId };
}

export function organizationOwner(organizationId: string): CreditOwner {
  return { ownerType: 'organization', ownerId: organizationId };
}

function creditOwnerWhere(owner: CreditOwner) {
  return and(
    eq(credit.ownerType, owner.ownerType),
    eq(credit.ownerId, owner.ownerId)
  );
}

function reservationOwnerWhere(owner: CreditOwner) {
  return and(
    eq(creditReservation.ownerType, owner.ownerType),
    eq(creditReservation.ownerId, owner.ownerId)
  );
}

/**
 * 写入形态:owner_* 可缺省 —— createCredit 落到 ('user', userId),与 DB 侧
 * BEFORE INSERT 触发器同一条规则;旧写入点(支付 / 订阅 / 退款对冲)不用改。
 */
export type NewCredit = Omit<
  typeof credit.$inferInsert,
  'ownerType' | 'ownerId'
> & {
  ownerType?: 'user' | 'organization';
  ownerId?: string;
};
export type UpdateCredit = Partial<
  Omit<NewCredit, 'id' | 'transactionNo' | 'createdAt'>
>;

export enum CreditStatus {
  ACTIVE = 'active',
  EXPIRED = 'expired',
  DELETED = 'deleted',
}

/** A grant adds credits to a bucket; a consume row records spending from buckets. */
export enum CreditTransactionType {
  GRANT = 'grant',
  CONSUME = 'consume',
}

/** Why a ledger row exists (stored as text). PAYMENT, SUBSCRIPTION and RENEWAL come from billing integrations, which this build does not ship. */
export enum CreditTransactionScene {
  PAYMENT = 'payment',
  SUBSCRIPTION = 'subscription',
  RENEWAL = 'renewal',
  GIFT = 'gift',
  REWARD = 'reward',
  /** Moving buckets between a personal account and a workspace pool (expiry is kept). */
  WORKSPACE_TRANSFER = 'workspace_transfer',
  /** What is left in a deleted workspace pool, returned to its owner. */
  WORKSPACE_RETURN = 'workspace_return',
}

const DAY_MS = 86_400_000;

/**
 * Expiry for a new grant: null when it never expires, otherwise `currentPeriodEnd`
 * when given, else `creditsValidDays` from now.
 */
export function calculateCreditExpirationTime({
  creditsValidDays,
  currentPeriodEnd,
}: {
  creditsValidDays: number;
  currentPeriodEnd?: Date;
}): Date | null {
  if (!creditsValidDays || creditsValidDays <= 0) return null;
  return currentPeriodEnd ? new Date(currentPeriodEnd) : new Date(Date.now() + creditsValidDays * DAY_MS);
}

/** Grant buckets that can still be spent: active, not empty, not expired. */
function spendableGrants(owner: CreditOwner, now = new Date()) {
  return and(
    creditOwnerWhere(owner),
    eq(credit.transactionType, CreditTransactionType.GRANT),
    eq(credit.status, CreditStatus.ACTIVE),
    gt(credit.remainingCredits, 0),
    or(isNull(credit.expiresAt), gt(credit.expiresAt, now))
  );
}

/** 补齐记账主体:缺省 = 个人账本(与 DB 触发器同一规则,但这里让 TS 类型也闭合)。 */
export function withCreditOwner(
  newCredit: NewCredit
): typeof credit.$inferInsert {
  return {
    ...newCredit,
    ownerType: newCredit.ownerType ?? 'user',
    ownerId: newCredit.ownerId ?? newCredit.userId,
  };
}

export async function createCredit(newCredit: NewCredit) {
  const [row] = await db().insert(credit).values(withCreditOwner(newCredit)).returning();
  return row;
}

type LedgerFilter = {
  /** The person who caused the entry (admin views). */
  userId?: string;
  /** The account the entry is booked to: a personal ledger or a workspace pool. */
  owner?: CreditOwner;
  status?: CreditStatus;
  transactionType?: CreditTransactionType;
};

function ledgerWhere({ userId, owner, status, transactionType }: LedgerFilter) {
  return and(
    userId ? eq(credit.userId, userId) : undefined,
    owner ? creditOwnerWhere(owner) : undefined,
    status ? eq(credit.status, status) : undefined,
    transactionType ? eq(credit.transactionType, transactionType) : undefined
  );
}

/** Ledger rows, newest first; `getUser` attaches the acting user to each row. */
export async function getCredits({
  getUser = false,
  page = 1,
  limit = 30,
  ...filter
}: LedgerFilter & { getUser?: boolean; page?: number; limit?: number }): Promise<Credit[]> {
  const rows = await db()
    .select()
    .from(credit)
    .where(ledgerWhere(filter))
    .orderBy(desc(credit.createdAt))
    .limit(limit)
    .offset((page - 1) * limit);
  return getUser ? appendUserToResult(rows) : rows;
}

export async function getCreditsCount(filter: LedgerFilter): Promise<number> {
  const [row] = await db().select({ total: count() }).from(credit).where(ledgerWhere(filter));
  return Number(row?.total ?? 0);
}

const CONSUME_BATCH_SIZE = 1000;
const CONSUME_MAX_BATCHES = 10;

/**
 * Spends `credits` from the owner's buckets, soonest-expiring first (buckets
 * that never expire last), and writes one CONSUME row describing which buckets
 * paid. Runs in `tx` when given, otherwise in its own transaction.
 *
 * Throws when the balance is short, including when a concurrent capture drained
 * a bucket between the balance check and the row locks; the transaction then
 * rolls back so the ledger never records more than was taken.
 */
export async function consumeCredits({
  userId,
  owner,
  credits,
  scene,
  description,
  metadata,
  tx,
}: {
  /** Who spent (the consume row's user_id); also the owner when `owner` is omitted. */
  userId: string;
  /** Account to charge; defaults to the user's personal ledger. */
  owner?: CreditOwner;
  credits: number;
  scene?: string;
  description?: string;
  metadata?: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  tx?: any;
}) {
  const payer = owner ?? userOwner(userId);
  const now = new Date();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const run = async (t: any) => {
    const [balance] = await t.select({ total: sum(credit.remainingCredits) }).from(credit).where(spendableGrants(payer, now));
    const available = Number(balance?.total ?? 0);
    if (available < credits) throw new Error(`Insufficient credits, ${available} < ${credits}`);

    let owed = credits;
    const paidFrom: Record<string, unknown>[] = [];
    // Each pass re-reads from the top: emptied buckets drop out of the filter.
    for (let pass = 1; owed > 0; pass++) {
      if (pass > CONSUME_MAX_BATCHES) throw new Error(`Too many batches: ${pass} > ${CONSUME_MAX_BATCHES}`);
      const buckets = await t
        .select()
        .from(credit)
        .where(spendableGrants(payer, now))
        .orderBy(asc(credit.expiresAt))
        .limit(CONSUME_BATCH_SIZE)
        .for('update');
      if (!buckets?.length) break;

      for (const bucket of buckets) {
        if (owed <= 0) break;
        const take = Math.min(owed, bucket.remainingCredits);
        const after = bucket.remainingCredits - take;
        await t.update(credit).set({ remainingCredits: after }).where(eq(credit.id, bucket.id));
        paidFrom.push({
          creditId: bucket.id,
          transactionNo: bucket.transactionNo,
          expiresAt: bucket.expiresAt,
          creditsToConsume: owed,
          creditsConsumed: take,
          creditsBefore: bucket.remainingCredits,
          creditsAfter: after,
          batchSize: CONSUME_BATCH_SIZE,
          batchNo: pass,
        });
        owed -= take;
      }
    }
    if (owed > 0) throw new Error(`Insufficient credits during consume, short ${owed}`);

    const entry = withCreditOwner({
      id: getUuid(),
      transactionNo: getSnowId(),
      transactionType: CreditTransactionType.CONSUME,
      transactionScene: scene,
      userId,
      ownerType: payer.ownerType,
      ownerId: payer.ownerId,
      status: CreditStatus.ACTIVE,
      description,
      credits: -credits,
      consumedDetail: JSON.stringify(paidFrom),
      metadata,
    });
    await t.insert(credit).values(entry);
    return { ...entry, consumedItems: paidFrom };
  };

  return tx ? run(tx) : db().transaction(run);
}

/** Spendable balance of a personal ledger (user id) or of any owner. */
export async function getRemainingCredits(owner: CreditOwnerLike): Promise<number> {
  const [row] = await db()
    .select({ total: sum(credit.remainingCredits) })
    .from(credit)
    .where(spendableGrants(ownerOf(owner)));
  return Number(row?.total ?? 0);
}

// get held credits: sum of HELD credit_reservation rows (generation holds).
// Dialect-agnostic: table objects come from '@/config/db/schema' (aliased per
// DATABASE_PROVIDER), so this single query serves sqlite/D1 and Postgres.
// Postgres walks idx_credit_reservation_owner_state (owner_id, state).
// Before the H-day switch D1 has no reservation writer, so this is always 0
// and the legacy single-number semantics are unchanged.
export async function getHeldCredits(owner: CreditOwnerLike): Promise<number> {
  const [result] = await db()
    .select({
      total: sum(creditReservation.credits),
    })
    .from(creditReservation)
    .where(
      and(
        reservationOwnerWhere(ownerOf(owner)),
        eq(creditReservation.state, 'HELD')
      )
    );

  // sum() over an empty set yields NULL — `|| '0'` is the COALESCE(...,0).
  return parseInt(result?.total || '0');
}

// get credit summary — the three-figure read surface
//   balance   = ACTIVE grant sum (existing getRemainingCredits semantics)
//   held      = HELD reservation sum (frozen while generations are in flight)
//   available = balance - held (what the user can actually spend)
export async function getCreditSummary(
  owner: CreditOwnerLike
): Promise<CreditSummary> {
  const [balanceCredits, heldCredits] = await Promise.all([
    getRemainingCredits(owner),
    getHeldCredits(owner),
  ]);

  return {
    balanceCredits,
    heldCredits,
    availableCredits: balanceCredits - heldCredits,
  };
}

// get recent reservations — read-only ledger view for /settings/credits.
// State transitions (HELD -> CAPTURED / RELEASED) happen exclusively in the
// kernel settlement path; the UI never mutates reservations.
export async function getRecentReservations(
  owner: CreditOwnerLike,
  limit = 20
): Promise<ReservationView[]> {
  return await db()
    .select({
      id: creditReservation.id,
      jobId: creditReservation.jobId,
      credits: creditReservation.credits,
      state: creditReservation.state,
      createdAt: creditReservation.createdAt,
    })
    .from(creditReservation)
    .where(reservationOwnerWhere(ownerOf(owner)))
    .orderBy(desc(creditReservation.createdAt))
    .limit(limit);
}

// get credit ledger — the user-facing history feed behind the Credits History
// modal. Two sources merged newest-first:
//   spent/refunded — credit_reservation CAPTURED/REVERSED rows joined to job
//     (+ canonical_model for the display name) for attribution (the kernel settlement path never writes consume rows
//     into `credit`, it drains grant buckets in place);
//   granted        — `credit` grant rows (active or expired; history keeps
//     expired grants visible).
// Cursor pagination on createdAt: each source is windowed to `limit` rows
// below the cursor, so the merged top `limit` is exact without a cross-dialect
// UNION.
export type CreditLedgerRow = Omit<CreditLedgerEntry, 'createdAt'> & {
  createdAt: Date;
};

export async function getCreditLedger({
  userId,
  owner,
  kind,
  before,
  limit = 20,
}: {
  /** 兼容旧调用:个人账本。 */
  userId?: string;
  /** 记账主体;给了就以它为准(工作区账单)。 */
  owner?: CreditOwner;
  kind?: 'spent' | 'granted' | 'refunded';
  before?: Date;
  limit?: number;
}): Promise<CreditLedgerRow[]> {
  const ledgerOwner = owner ?? userOwner(userId ?? '');
  const fetchReservationRows = async (): Promise<CreditLedgerRow[]> => {
    const states =
      kind === 'spent'
        ? ['CAPTURED']
        : kind === 'refunded'
          ? ['REVERSED']
          : ['CAPTURED', 'REVERSED'];
    const rows = await db()
      .select({
        id: creditReservation.id,
        state: creditReservation.state,
        credits: creditReservation.credits,
        createdAt: creditReservation.createdAt,
        capability: job.capability,
        modelId: job.canonicalModelId,
        modelName: canonicalModel.displayName,
      })
      .from(creditReservation)
      .leftJoin(job, eq(creditReservation.jobId, job.id))
      .leftJoin(canonicalModel, eq(job.canonicalModelId, canonicalModel.id))
      .where(
        and(
          reservationOwnerWhere(ledgerOwner),
          inArray(creditReservation.state, states),
          before ? lt(creditReservation.createdAt, before) : undefined
        )
      )
      .orderBy(desc(creditReservation.createdAt))
      .limit(limit);
    type ReservationLedgerRow = {
      id: string;
      state: string;
      credits: number;
      createdAt: Date;
      capability: string | null;
      modelId: string | null;
      modelName: string | null;
    };
    return rows.map((row: ReservationLedgerRow) => ({
      id: row.id,
      kind: row.state === 'REVERSED' ? ('refunded' as const) : ('spent' as const),
      credits: row.credits,
      createdAt: row.createdAt,
      capability: row.capability,
      modelId: row.modelId,
      modelName: row.modelName,
      scene: null,
      description: null,
    }));
  };

  const fetchGrantRows = async (): Promise<CreditLedgerRow[]> => {
    const rows = await db()
      .select()
      .from(credit)
      .where(
        and(
          creditOwnerWhere(ledgerOwner),
          eq(credit.transactionType, CreditTransactionType.GRANT),
          ne(credit.status, CreditStatus.DELETED),
          before ? lt(credit.createdAt, before) : undefined
        )
      )
      .orderBy(desc(credit.createdAt))
      .limit(limit);
    return rows.map((row: Credit) => ({
      id: row.id,
      kind: 'granted' as const,
      credits: row.credits,
      createdAt: row.createdAt,
      capability: null,
      modelId: null,
      modelName: null,
      scene: row.transactionScene,
      description: row.description,
    }));
  };

  /*
   * 直扣消费行(consumeCredits 写的 CONSUME 行)默认**不在**账单里:
   * 内核消费的事实源是 reservation 行,把 CONSUME 全量放进来会双显。
   * 这里按 scene 白名单只放非内核场景;capability 按场景映射,流水弹层的
   * 图标/标题分支靠它。2026-09-11 补齐 Ori agent 回合与 IP 安全扫描 ——
   * 此前只有 director_agent,用户看到 IP 扫描失败退回的 +10 却看不到那笔
   * -10(账户就绪度审计「账单白名单」)。新加直扣场景必须同步登记到这里。
   */
  const CONSUME_LEDGER_SCENES: Record<string, string> = {
    director_agent: 'director.agent',
    ori_agent: 'ori.agent',
    ip_safety_scan: 'asset.ip_scan',
    // 划拨出去的那笔在本主体账单里是一笔支出(对方主体收到 grant 行)。
    workspace_transfer: 'workspace.transfer',
    workspace_return: 'workspace.return',
  };
  const fetchConsumeRows = async (): Promise<CreditLedgerRow[]> => {
    const rows = await db()
      .select()
      .from(credit)
      .where(
        and(
          creditOwnerWhere(ledgerOwner),
          eq(credit.transactionType, CreditTransactionType.CONSUME),
          inArray(
            credit.transactionScene,
            Object.keys(CONSUME_LEDGER_SCENES)
          ),
          before ? lt(credit.createdAt, before) : undefined
        )
      )
      .orderBy(desc(credit.createdAt))
      .limit(limit);
    return rows.map((row: Credit) => ({
      id: row.id,
      kind: 'spent' as const,
      credits: Math.abs(row.credits),
      createdAt: row.createdAt,
      capability: CONSUME_LEDGER_SCENES[row.transactionScene ?? ''] ?? null,
      modelId: null,
      modelName: null,
      scene: row.transactionScene,
      description: row.description,
    }));
  };

  const sources: Promise<CreditLedgerRow[]>[] = [];
  if (kind !== 'granted') sources.push(fetchReservationRows());
  if (kind === 'spent' || !kind) sources.push(fetchConsumeRows());
  if (!kind || kind === 'granted') sources.push(fetchGrantRows());

  const merged = (await Promise.all(sources)).flat();
  merged.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  return merged.slice(0, limit);
}

/**
 * 见面礼授予行的 transaction_no:按用户派生而不是雪花号,让 credit 表上
 * 唯一约束 `credit_transaction_no_unique` 真的挡住二次授予 —— 注册钩子
 * 重入、admin 手工补发、脚本重跑,同一个用户最多一行见面礼。
 */
export function welcomeGrantTransactionNo(userId: string) {
  return `welcome-${userId}`;
}

/**
 * Welcome credits for a new account, driven by the `initial_credits_*` settings.
 * Safe to call more than once: the per-user transaction number is unique.
 */
export async function grantCreditsForNewUser(user: User) {
  const settings = await getAllConfigs();
  if (settings.initial_credits_enabled !== 'true') return;
  const credits = Number.parseInt(settings.initial_credits_amount ?? '', 10) || 0;
  if (credits <= 0) return;

  const transactionNo = welcomeGrantTransactionNo(user.id);
  const [existing] = await db().select().from(credit).where(eq(credit.transactionNo, transactionNo)).limit(1);
  if (existing) return existing;

  return grantCreditsForUser({
    user,
    credits,
    validDays: Number.parseInt(settings.initial_credits_valid_days ?? '', 10) || 0,
    description: settings.initial_credits_description || 'Welcome credits',
    transactionNo,
  });
}

/** A gift bucket on the user's personal ledger. `validDays` ≤ 0 means it never expires. */
export async function grantCreditsForUser({
  user,
  credits,
  validDays,
  description,
  transactionNo,
}: {
  user: User;
  credits: number;
  validDays?: number;
  description?: string;
  /** Idempotency key (unique in the table); a snowflake id when omitted. */
  transactionNo?: string;
}) {
  if (credits <= 0) return;
  const bucket: NewCredit = {
    id: getUuid(),
    userId: user.id,
    userEmail: user.email,
    orderNo: '',
    subscriptionNo: '',
    transactionNo: transactionNo || getSnowId(),
    transactionType: CreditTransactionType.GRANT,
    transactionScene: CreditTransactionScene.GIFT,
    credits,
    remainingCredits: credits,
    description: description || 'Granted credits',
    expiresAt: calculateCreditExpirationTime({ creditsValidDays: validDays ?? 0 }),
    status: CreditStatus.ACTIVE,
  };
  await createCredit(bucket);
  return bucket;
}

/**
 * 给指定记账主体授予一桶积分(团队工作区第二期):划拨 / 退回用它逐桶落
 * 到对方主体,expiresAt 由调用方原样带过来(不允许在划拨里改到期时间)。
 * actor = 经手人,落 user_id / user_email。
 */
export async function grantCreditsToOwner({
  owner,
  actor,
  credits,
  expiresAt,
  scene,
  description,
  transactionNo,
  metadata,
  tx,
}: {
  owner: CreditOwner;
  actor: { id: string; email?: string | null };
  credits: number;
  expiresAt: Date | null;
  scene: CreditTransactionScene | string;
  description?: string;
  /** 幂等键(表上唯一);缺省雪花号。 */
  transactionNo?: string;
  metadata?: string;
  tx?: any;
}) {
  if (credits <= 0) return undefined;
  const row = withCreditOwner({
    id: getUuid(),
    userId: actor.id,
    userEmail: actor.email ?? '',
    ownerType: owner.ownerType,
    ownerId: owner.ownerId,
    orderNo: '',
    subscriptionNo: '',
    transactionNo: transactionNo || getSnowId(),
    transactionType: CreditTransactionType.GRANT,
    transactionScene: scene,
    credits,
    remainingCredits: credits,
    description: description || 'grant credits',
    expiresAt,
    status: CreditStatus.ACTIVE,
    metadata,
  });
  await (tx ?? db()).insert(credit).values(row);
  return row;
}
