import { cache } from 'react';
import { and, asc, eq, gt, inArray, isNull, or } from 'drizzle-orm';

import { db } from '@/core/db';
import { grants } from '@/core/rbac/codes';
import { permission, role, rolePermission, userRole } from '@/config/db/schema';
import { getUuid } from '@/shared/lib/hash';
import { getAllConfigs } from '@/shared/models/config';
import type { User } from '@/shared/models/user';

export type Role = typeof role.$inferSelect;
export type Permission = typeof permission.$inferSelect;
export type UpdateRole = Partial<Pick<Role, 'title' | 'description' | 'status' | 'sort'>>;

export const ROLE_ACTIVE = 'active';

// ---- roles and permissions -------------------------------------------------

export async function getRoles(): Promise<Role[]> {
  return db().select().from(role).where(eq(role.status, ROLE_ACTIVE)).orderBy(asc(role.sort), asc(role.name));
}

export async function getRoleById(id: string): Promise<Role | undefined> {
  const [row] = await db().select().from(role).where(eq(role.id, id));
  return row;
}

export async function getRoleByName(name: string): Promise<Role | undefined> {
  const [row] = await db().select().from(role).where(eq(role.name, name));
  return row;
}

export async function updateRole(id: string, changes: UpdateRole): Promise<Role | undefined> {
  const [row] = await db().update(role).set(changes).where(eq(role.id, id)).returning();
  return row;
}

export async function getPermissions(): Promise<Permission[]> {
  return db().select().from(permission).orderBy(asc(permission.code));
}

/** Permissions linked to one role. */
export async function getRolePermissions(roleId: string): Promise<Permission[]> {
  const rows: { permission: Permission }[] = await db()
    .select({ permission })
    .from(rolePermission)
    .innerJoin(permission, eq(rolePermission.permissionId, permission.id))
    .where(eq(rolePermission.roleId, roleId));
  return rows.map((row) => row.permission);
}

/** Makes `permissionIds` the complete permission set of a role. */
export async function replaceRolePermissions(roleId: string, permissionIds: string[]): Promise<void> {
  const unique = [...new Set(permissionIds)];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await db().transaction(async (tx: any) => {
    await tx.delete(rolePermission).where(eq(rolePermission.roleId, roleId));
    if (unique.length) {
      await tx
        .insert(rolePermission)
        .values(unique.map((permissionId) => ({ id: getUuid(), roleId, permissionId })));
    }
  });
}

// ---- user assignments ------------------------------------------------------

/** Active, unexpired roles of a user (cached per request). */
export const getUserRoles = cache(async (userId: string): Promise<Role[]> => {
  const rows: { role: Role }[] = await db()
    .select({ role })
    .from(userRole)
    .innerJoin(role, eq(userRole.roleId, role.id))
    .where(
      and(
        eq(userRole.userId, userId),
        eq(role.status, ROLE_ACTIVE),
        or(isNull(userRole.expiresAt), gt(userRole.expiresAt, new Date()))
      )
    );
  return rows.map((row) => row.role);
});

/** Active, unexpired roles for several users at once, keyed by user id. */
export async function getRolesForUsers(userIds: string[]): Promise<Map<string, Role[]>> {
  const byUser = new Map<string, Role[]>(userIds.map((id) => [id, []]));
  if (userIds.length === 0) return byUser;
  const rows: { userId: string; role: Role }[] = await db()
    .select({ userId: userRole.userId, role })
    .from(userRole)
    .innerJoin(role, eq(userRole.roleId, role.id))
    .where(
      and(
        inArray(userRole.userId, userIds),
        eq(role.status, ROLE_ACTIVE),
        or(isNull(userRole.expiresAt), gt(userRole.expiresAt, new Date()))
      )
    );
  for (const row of rows) byUser.get(row.userId)?.push(row.role);
  return byUser;
}

/** Makes `roleIds` the complete role set of a user. */
export async function replaceUserRoles(userId: string, roleIds: string[]): Promise<void> {
  const unique = [...new Set(roleIds)];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await db().transaction(async (tx: any) => {
    await tx.delete(userRole).where(eq(userRole.userId, userId));
    if (unique.length) {
      await tx.insert(userRole).values(unique.map((roleId) => ({ id: getUuid(), userId, roleId })));
    }
  });
}

/** Adds one role to a user unless they already hold it. */
export async function addUserRole(userId: string, roleId: string, since?: Date): Promise<void> {
  const [existing] = await db()
    .select({ id: userRole.id })
    .from(userRole)
    .where(and(eq(userRole.userId, userId), eq(userRole.roleId, roleId)));
  if (existing) return;
  await db().insert(userRole).values({ id: getUuid(), userId, roleId, createdAt: since });
}

// ---- checks ----------------------------------------------------------------

/** The permission codes a user holds through their roles (cached per request). */
const getGrantedCodes = cache(async (userId: string): Promise<ReadonlySet<string>> => {
  const roles = await getUserRoles(userId);
  if (roles.length === 0) return new Set();
  const rows: { code: string }[] = await db()
    .selectDistinct({ code: permission.code })
    .from(rolePermission)
    .innerJoin(permission, eq(rolePermission.permissionId, permission.id))
    .where(
      inArray(
        rolePermission.roleId,
        roles.map((r) => r.id)
      )
    );
  return new Set(rows.map((row) => row.code));
});

export const hasPermission = cache(async (userId: string, code: string): Promise<boolean> =>
  grants(await getGrantedCodes(userId), code)
);

export async function hasAnyPermission(userId: string, codes: string[]): Promise<boolean> {
  const granted = await getGrantedCodes(userId);
  return codes.some((code) => grants(granted, code));
}

export async function hasAllPermissions(userId: string, codes: string[]): Promise<boolean> {
  const granted = await getGrantedCodes(userId);
  return codes.every((code) => grants(granted, code));
}

export async function hasRole(userId: string, roleName: string): Promise<boolean> {
  return (await getUserRoles(userId)).some((r) => r.name === roleName);
}

export async function hasAnyRole(userId: string, roleNames: string[]): Promise<boolean> {
  const names = new Set((await getUserRoles(userId)).map((r) => r.name));
  return roleNames.some((name) => names.has(name));
}

/**
 * Gives a newly registered user the role named in the `initial_role_name`
 * setting, when `initial_role_enabled` is on. Never throws: sign-up must not fail on it.
 */
export async function grantRoleForNewUser(user: Pick<User, 'id' | 'createdAt'>): Promise<void> {
  try {
    const settings = await getAllConfigs();
    if (settings.initial_role_enabled !== 'true' || !settings.initial_role_name) return;
    const initial = await getRoleByName(settings.initial_role_name);
    if (initial) await addUserRole(user.id, initial.id, user.createdAt);
  } catch (error) {
    console.error('[rbac] could not grant the initial role', error);
  }
}
