import { and, eq, gt, isNull, or } from 'drizzle-orm';

import { db } from '@/core/db';
import { credit, creditReservation } from '@/config/db/schema';
import type { CreditSummary } from '@/shared/contracts/credits';

import {
  CreditOwner,
  CreditStatus,
  CreditTransactionScene,
  CreditTransactionType,
  consumeCredits,
  getCreditSummary,
  grantCreditsToOwner,
  organizationOwner,
  userOwner,
} from './credit';
import { getMemberRole } from './user';

/**
 * 工作区积分池(团队工作区第二期,spec §4.4)。
 *
 * 第二期不碰支付:充值仍进个人账户,池子靠**划拨**进钱。划拨逐桶保留
 * expires_at —— 从哪几个授予桶扣的,就在对方主体按同样到期时间建同样几桶,
 * 杜绝「把 30 天见面礼划进工作区洗成永不过期」。
 *
 * 权限:划入 = owner/admin;划出 = owner。删除工作区时池里剩余逐桶退回执行
 * 删除的 owner;有 HELD 预留(任务在跑)时拒绝删除。
 */
export type TransferDirection = 'in' | 'out';

export class WorkspaceCreditsError extends Error {
  constructor(
    public readonly code:
      | 'NOT_A_MEMBER'
      | 'FORBIDDEN'
      | 'INVALID_AMOUNT'
      | 'INSUFFICIENT_CREDITS'
      | 'HELD_RESERVATIONS',
    message?: string
  ) {
    super(message ?? code);
  }
}

export function canTransfer(role: string | null, direction: TransferDirection) {
  if (!role) return false;
  if (direction === 'in') return role === 'owner' || role === 'admin';
  return role === 'owner';
}

export async function getWorkspaceCreditsView({
  userId,
  organizationId,
}: {
  userId: string;
  organizationId: string;
}): Promise<{
  role: string;
  workspace: CreditSummary;
  personal: CreditSummary;
}> {
  const role = await getMemberRole(userId, organizationId);
  if (!role) throw new WorkspaceCreditsError('NOT_A_MEMBER');
  const [workspace, personal] = await Promise.all([
    getCreditSummary(organizationOwner(organizationId)),
    getCreditSummary(userOwner(userId)),
  ]);
  return { role, workspace, personal };
}

/**
 * 个人 ↔ 工作区划拨。同一事务:从 from 主体 FIFO 核销(写一条 CONSUME 行,
 * consumedDetail 记下动了哪些桶),再按 consumedDetail 逐桶在 to 主体建 grant。
 * 可用额按三口径 available(balance − held)判,不让划走的钱压到在跑的预留上。
 */
export async function transferWorkspaceCredits({
  actor,
  organizationId,
  credits,
  direction,
}: {
  actor: { id: string; email?: string | null };
  organizationId: string;
  credits: number;
  direction: TransferDirection;
}): Promise<{ transferred: number; buckets: number }> {
  if (!Number.isInteger(credits) || credits <= 0) {
    throw new WorkspaceCreditsError('INVALID_AMOUNT');
  }
  const role = await getMemberRole(actor.id, organizationId);
  if (!role) throw new WorkspaceCreditsError('NOT_A_MEMBER');
  if (!canTransfer(role, direction)) throw new WorkspaceCreditsError('FORBIDDEN');

  const from: CreditOwner =
    direction === 'in' ? userOwner(actor.id) : organizationOwner(organizationId);
  const to: CreditOwner =
    direction === 'in' ? organizationOwner(organizationId) : userOwner(actor.id);

  const available = (await getCreditSummary(from)).availableCredits;
  if (available < credits) {
    throw new WorkspaceCreditsError(
      'INSUFFICIENT_CREDITS',
      `available ${available} < ${credits}`
    );
  }

  return await db().transaction(async (tx: any) => {
    const consumed = await consumeCredits({
      userId: actor.id,
      owner: from,
      credits,
      scene: CreditTransactionScene.WORKSPACE_TRANSFER,
      description:
        direction === 'in'
          ? `Transfer to workspace ${organizationId}`
          : `Transfer from workspace ${organizationId}`,
      metadata: JSON.stringify({ direction, organizationId }),
      tx,
    });
    let buckets = 0;
    for (const item of consumed.consumedItems as {
      creditId: string;
      expiresAt: Date | null;
      creditsConsumed: number;
    }[]) {
      if (item.creditsConsumed <= 0) continue;
      buckets += 1;
      await grantCreditsToOwner({
        owner: to,
        actor,
        credits: item.creditsConsumed,
        expiresAt: item.expiresAt ? new Date(item.expiresAt) : null,
        scene: CreditTransactionScene.WORKSPACE_TRANSFER,
        description:
          direction === 'in'
            ? `Transferred into workspace by ${actor.email || actor.id}`
            : `Transferred back from workspace ${organizationId}`,
        transactionNo: `${consumed.transactionNo}-${buckets}`,
        metadata: JSON.stringify({
          direction,
          organizationId,
          sourceCreditId: item.creditId,
        }),
        tx,
      });
    }
    return { transferred: credits, buckets };
  });
}

/** 工作区名下还有 HELD 预留(任务在跑)吗。 */
export async function hasHeldReservations(organizationId: string) {
  const [row] = await db()
    .select({ id: creditReservation.id })
    .from(creditReservation)
    .where(
      and(
        eq(creditReservation.ownerType, 'organization'),
        eq(creditReservation.ownerId, organizationId),
        eq(creditReservation.state, 'HELD')
      )
    )
    .limit(1);
  return !!row;
}

/**
 * 删除工作区前:池里剩余的每个授予桶原样(同 expires_at)退回 owner,
 * 原桶清零并置 DELETED。挂在插件 beforeDeleteOrganization 上:先退再删,
 * 删失败也只是「池空了、组织还在」,可再划回;反过来「删了才退」一旦失败
 * 积分就真丢了。
 */
export async function returnWorkspaceCreditsToOwner({
  organizationId,
  owner,
}: {
  organizationId: string;
  owner: { id: string; email?: string | null };
}): Promise<{ returned: number; buckets: number }> {
  if (await hasHeldReservations(organizationId)) {
    throw new WorkspaceCreditsError(
      'HELD_RESERVATIONS',
      'Workspace still has running jobs; wait for them to finish before deleting'
    );
  }
  const now = new Date();
  return await db().transaction(async (tx: any) => {
    const rows: (typeof credit.$inferSelect)[] = await tx
      .select()
      .from(credit)
      .where(
        and(
          eq(credit.ownerType, 'organization'),
          eq(credit.ownerId, organizationId),
          eq(credit.transactionType, CreditTransactionType.GRANT),
          eq(credit.status, CreditStatus.ACTIVE),
          gt(credit.remainingCredits, 0),
          or(isNull(credit.expiresAt), gt(credit.expiresAt, now))
        )
      )
      .for('update');
    let returned = 0;
    let buckets = 0;
    for (const row of rows) {
      const amount = row.remainingCredits;
      await tx
        .update(credit)
        .set({
          remainingCredits: 0,
          status: CreditStatus.DELETED,
          description: `${row.description || 'Grant credit'} (returned ${amount} on workspace delete)`,
        })
        .where(eq(credit.id, row.id));
      buckets += 1;
      returned += amount;
      await grantCreditsToOwner({
        owner: userOwner(owner.id),
        actor: owner,
        credits: amount,
        expiresAt: row.expiresAt,
        scene: CreditTransactionScene.WORKSPACE_RETURN,
        description: `Returned from deleted workspace ${organizationId}`,
        transactionNo: `wsreturn-${row.id}`,
        metadata: JSON.stringify({ organizationId, sourceCreditId: row.id }),
        tx,
      });
    }
    return { returned, buckets };
  });
}
