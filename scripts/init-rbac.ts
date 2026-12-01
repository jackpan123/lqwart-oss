/**
 * Creates the default permissions and roles (idempotent) and can make one
 * user a super admin.
 *
 *   pnpm rbac:init
 *   pnpm rbac:init --admin-email=you@example.com
 *
 * Re-running updates role permissions to match src/shared/services/rbac-catalog.ts;
 * role titles and descriptions edited in the admin console are kept.
 */
import { eq } from 'drizzle-orm';

import { closeDb, db } from '@/core/db';
import { permission, role, user } from '@/config/db/schema';
import { getUuid } from '@/shared/lib/hash';
import { addUserRole, replaceRolePermissions } from '@/shared/services/rbac';
import { expandGrants, PERMISSION_SEEDS, ROLE_SEEDS } from '@/shared/services/rbac-catalog';

function argValue(name: string): string | undefined {
  const prefix = `--${name}=`;
  return process.argv.find((arg) => arg.startsWith(prefix))?.slice(prefix.length);
}

async function upsertPermissions(): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  for (const seed of PERMISSION_SEEDS) {
    const [existing] = await db().select({ id: permission.id }).from(permission).where(eq(permission.code, seed.code));
    if (existing) {
      await db().update(permission).set(seed).where(eq(permission.id, existing.id));
      ids.set(seed.code, existing.id);
    } else {
      const id = getUuid();
      await db().insert(permission).values({ id, ...seed });
      ids.set(seed.code, id);
    }
  }
  return ids;
}

async function upsertRoles(permissionIds: Map<string, string>): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  for (const seed of ROLE_SEEDS) {
    const [existing] = await db().select({ id: role.id }).from(role).where(eq(role.name, seed.name));
    const roleId = existing?.id ?? getUuid();
    if (!existing) {
      await db().insert(role).values({
        id: roleId,
        name: seed.name,
        title: seed.title,
        description: seed.description,
        status: 'active',
        sort: seed.sort,
      });
    }
    const codes = expandGrants(seed.grants, [...permissionIds.keys()]);
    await replaceRolePermissions(
      roleId,
      codes.map((code) => permissionIds.get(code)).filter((id): id is string => !!id)
    );
    ids.set(seed.name, roleId);
    console.log(`role ${seed.name}: ${existing ? 'updated' : 'created'}, ${codes.length} permission(s)`);
  }
  return ids;
}

async function main() {
  const permissionIds = await upsertPermissions();
  console.log(`${permissionIds.size} permissions in place`);
  const roleIds = await upsertRoles(permissionIds);

  const email = argValue('admin-email');
  if (email) {
    const [account] = await db().select({ id: user.id }).from(user).where(eq(user.email, email));
    if (!account) {
      console.error(`No user with email ${email}. Sign up first, then run this again.`);
      process.exitCode = 1;
      return;
    }
    await addUserRole(account.id, roleIds.get('super_admin')!);
    console.log(`${email} is now a super admin`);
  } else {
    console.log('Tip: pass --admin-email=you@example.com to grant yourself the super_admin role.');
  }
}

main()
  .catch((error) => {
    console.error('RBAC setup failed:', error);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
