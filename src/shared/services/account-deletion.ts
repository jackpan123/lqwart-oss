import { and, eq } from 'drizzle-orm';

import { db } from '@/core/db';
import { account, mediaAsset, session, user } from '@/config/db/schema';

/**
 * 删除账号(2026-09-11,账户就绪度审计「security 页空壳」)。
 *
 * 做的是**匿名化 + 断掉所有登录途径**,不是物理删 user 行:
 * - job / credit / credit_reservation 等资金与作业记录挂在 user.id 上,
 *   job.created_by_user_id 还是 RESTRICT 外键 —— 物理删要么被 FK 拦下,要么
 *   把账本一起级联掉(退款 / 对账 / 审计全断)。
 * - 匿名化后邮箱被释放(unique 约束),同一个人可以用原邮箱重新注册成一个
 *   全新账号;旧账号的积分与作品不会回来(提示文案已明说)。
 *
 * 具体:删 session(全设备登出)、删 account(密码 / OAuth 绑定全断)、
 * 媒体资产 state→DELETED(库里不可见;R2 对象由
 * 后续清理任务回收),user 行改成 `deleted+<id>@deleted.lqwart.invalid` +
 * 「Deleted account」。一个事务内完成。
 */
export const DELETED_ACCOUNT_EMAIL_DOMAIN = 'deleted.lqwart.invalid';
export const DELETED_ACCOUNT_NAME = 'Deleted account';

export function deletedAccountEmail(userId: string) {
  return `deleted+${userId}@${DELETED_ACCOUNT_EMAIL_DOMAIN}`;
}

export function isDeletedAccountEmail(email: string | null | undefined) {
  return !!email && email.endsWith(`@${DELETED_ACCOUNT_EMAIL_DOMAIN}`);
}

export async function deleteAccount(userId: string) {
  await db().transaction(async (tx: any) => {
    await tx.delete(session).where(eq(session.userId, userId));
    await tx.delete(account).where(eq(account.userId, userId));
    await tx
      .update(mediaAsset)
      .set({ state: 'DELETED' })
      .where(
        and(eq(mediaAsset.ownerType, 'user'), eq(mediaAsset.ownerId, userId))
      );
    await tx
      .update(user)
      .set({
        email: deletedAccountEmail(userId),
        name: DELETED_ACCOUNT_NAME,
        image: null,
        emailVerified: false,
      })
      .where(eq(user.id, userId));
  });
}
