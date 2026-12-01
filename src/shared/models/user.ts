import { cache } from 'react';
import { headers } from 'next/headers';
import { getSessionCookie } from 'better-auth/cookies';
import { and, count, desc, eq, inArray } from 'drizzle-orm';

import { getAuth } from '@/core/auth';
import { db } from '@/core/db';
import { member, user } from '@/config/db/schema';

import { mark, memoizeRequestRead, record } from '../lib/server-timing';
import { Permission, Role } from '../services/rbac';
import type { CreditOwner } from './credit';

export interface UserCredits {
  remainingCredits: number;
  expiresAt: Date | null;
  balanceCredits?: number;
  heldCredits?: number;
  availableCredits?: number;
}

export type User = typeof user.$inferSelect & {
  isAdmin?: boolean;
  activeOwner?: (CreditOwner & { role?: string }) | null;
  credits?: UserCredits;
  roles?: Role[];
  permissions?: Permission[];
};
export type NewUser = typeof user.$inferInsert;
export type UpdateUser = Partial<Omit<NewUser, 'id' | 'createdAt' | 'email'>>;

export async function updateUser(id: string, changes: UpdateUser): Promise<User | undefined> {
  const [row] = await db().update(user).set(changes).where(eq(user.id, id)).returning();
  return row;
}

export async function findUserById(id: string): Promise<User | undefined> {
  const [row] = await db().select().from(user).where(eq(user.id, id)).limit(1);
  return row;
}

type UserFilter = { email?: string };

const userWhere = ({ email }: UserFilter) => (email ? eq(user.email, email.trim().toLowerCase()) : undefined);

/** Accounts, newest first. */
export async function getUsers({
  page = 1,
  limit = 30,
  ...filter
}: UserFilter & { page?: number; limit?: number } = {}): Promise<User[]> {
  return db()
    .select()
    .from(user)
    .where(userWhere(filter))
    .orderBy(desc(user.createdAt))
    .limit(limit)
    .offset((page - 1) * limit);
}

export async function getUsersCount(filter: UserFilter = {}): Promise<number> {
  const [row] = await db().select({ total: count() }).from(user).where(userWhere(filter));
  return Number(row?.total ?? 0);
}

/** The signed-in user, or undefined. */
export async function getUserInfo() {
  return getSignUser();
}

/**
 * 当前请求的完整会话(user + session)。RSC 用 React cache;接口在 runWithTiming
 * 请求作用域内复用同一个校验 Promise。getSignUser / getActiveOwner 不重复校验,
 * 不同请求不共享结果(cookieCache 命中时不查库)。
 *
 * 未登录短路(LQW-228):请求里**既没有**会话 cookie、**也没有** Authorization 头时
 * 直接返回 null,不读配置、不构造鉴权实例 —— better-auth 的 getSession 在同一情形下
 * 也是第一步就返回 null(没有 session_token 签名 cookie → null),语义不变,只省掉
 * 那次配置读取。判据与 src/middleware.ts 同一个 getSessionCookie。只要带了会话
 * cookie(哪怕是伪造 / 过期的)或 Authorization 头,照旧走 better-auth 完整校验。
 */
const SIGN_SESSION_READ = Symbol('sign-session');

export const getSignSession = cache(() =>
  memoizeRequestRead(SIGN_SESSION_READ, async () => {
    const reqHeaders = await headers();
    if (!getSessionCookie(reqHeaders) && !reqHeaders.get('authorization')) {
      return null;
    }

    const auth = await getAuth();
    const session = await mark('session', () =>
      auth.api.getSession({ headers: reqHeaders })
    );

    return session ?? null;
  })
);

export async function getSignUser() {
  return (await getSignSession())?.user;
}

/**
 * 当前记账 / 归属主体(团队工作区第二期,spec §4.1):
 * - session.activeOrganizationId 有值**且**有 member 行 → ('organization', orgId);
 *   被移除后 cookie 里的旧 id 自动回落 Personal,不会把单记到已经不属于自己的池。
 * - 否则 → ('user', userId)。
 * 未登录返回 null。job.created_by_user_id 永远是 userId(审计谁点的)。
 */
export type ActiveOwner = CreditOwner & {
  userId: string;
  /** 组织主体时的成员角色;Personal 为 null。 */
  role: string | null;
};

export const getActiveOwner = cache(async (): Promise<ActiveOwner | null> => {
  const session = await getSignSession();
  if (!session?.user) return null;
  const userId = session.user.id;
  const orgId = (session.session as { activeOrganizationId?: string | null })
    .activeOrganizationId;
  if (orgId) {
    const role = await mark('owner', () => getMemberRole(userId, orgId));
    if (role) {
      return { ownerType: 'organization', ownerId: orgId, userId, role };
    }
  }
  record('owner', 0);
  return { ownerType: 'user', ownerId: userId, userId, role: null };
});

/** 用户在某组织的角色;非成员 null。 */
export async function getMemberRole(
  userId: string,
  organizationId: string
): Promise<string | null> {
  const [row] = await db()
    .select({ role: member.role })
    .from(member)
    .where(
      and(eq(member.userId, userId), eq(member.organizationId, organizationId))
    )
    .limit(1);
  return row?.role ?? null;
}

/**
 * 用户能不能访问某个主体名下的东西(job 读面 / 资产):个人主体只有本人,
 * 组织主体要是成员。
 */
export async function canUserAccessOwner(
  userId: string,
  owner: { ownerType: string; ownerId: string }
): Promise<boolean> {
  if (owner.ownerType === 'organization') {
    return (await getMemberRole(userId, owner.ownerId)) !== null;
  }
  return owner.ownerId === userId;
}

export async function isEmailVerified(email: string): Promise<boolean> {
  const normalized = String(email || '')
    .trim()
    .toLowerCase();
  if (!normalized) return false;

  const [row] = await db()
    .select({ emailVerified: user.emailVerified })
    .from(user)
    .where(eq(user.email, normalized))
    .limit(1);

  return !!row?.emailVerified;
}

/** Adds a `user` field to each row, looked up by the row's `userId` (one query). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function appendUserToResult<T extends { userId: string }>(rows: T[]): Promise<(T & { user?: any })[]> {
  if (!rows?.length) return rows;
  const ids = [...new Set(rows.map((row) => row.userId))];
  const found: User[] = await db().select().from(user).where(inArray(user.id, ids));
  const byId = new Map(found.map((u) => [u.id, u]));
  return rows.map((row) => ({ ...row, user: byId.get(row.userId) }));
}
