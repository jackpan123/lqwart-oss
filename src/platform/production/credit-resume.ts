import type { KernelDb } from '@/platform/kernel/accept';
import { and, eq, gt, isNull, or, sql } from 'drizzle-orm';

import * as s from '@/config/db/schema.postgres';

/** Cheap read before waking work; the money kernel still atomically validates
 * the exact price and reservations. A positive balance never authorizes a hold. */
export async function hasSpendableProductionCredits(
  db: KernelDb,
  ownerType: string,
  ownerId: string
) {
  const [grants, holds] = await Promise.all([
    db
      .select({
        total: sql<string>`coalesce(sum(${s.credit.remainingCredits}),0)`,
      })
      .from(s.credit)
      .where(
        and(
          eq(s.credit.ownerType, ownerType),
          eq(s.credit.ownerId, ownerId),
          eq(s.credit.transactionType, 'grant'),
          eq(s.credit.status, 'active'),
          gt(s.credit.remainingCredits, 0),
          or(isNull(s.credit.expiresAt), gt(s.credit.expiresAt, new Date()))
        )
      ),
    db
      .select({
        total: sql<string>`coalesce(sum(${s.creditReservation.credits}),0)`,
      })
      .from(s.creditReservation)
      .where(
        and(
          eq(s.creditReservation.ownerType, ownerType),
          eq(s.creditReservation.ownerId, ownerId),
          eq(s.creditReservation.state, 'HELD')
        )
      ),
  ]);
  return Number(grants[0]?.total ?? 0) - Number(holds[0]?.total ?? 0) > 0;
}
