/**
 * Gives a user a role, optionally for a limited time.
 *
 *   pnpm rbac:assign --email=user@example.com --role=admin
 *   pnpm rbac:assign --user-id=<id> --role=viewer --expires-days=30
 */
import { and, eq } from 'drizzle-orm';

import { closeDb, db } from '@/core/db';
import { role, user, userRole } from '@/config/db/schema';
import { getUuid } from '@/shared/lib/hash';
import { ROLE_SEEDS } from '@/shared/services/rbac-catalog';

function argValue(name: string): string | undefined {
  const prefix = `--${name}=`;
  return process.argv.find((arg) => arg.startsWith(prefix))?.slice(prefix.length);
}

function usage(): never {
  console.error('Usage: pnpm rbac:assign (--email=<email> | --user-id=<id>) --role=<name> [--expires-days=<n>]');
  console.error(`Default roles: ${ROLE_SEEDS.map((r) => r.name).join(', ')}`);
  process.exit(1);
}

async function main() {
  const email = argValue('email');
  const userId = argValue('user-id');
  const roleName = argValue('role');
  const expiresDays = argValue('expires-days');
  if ((!email && !userId) || !roleName) usage();

  const [account] = await db()
    .select({ id: user.id, email: user.email })
    .from(user)
    .where(email ? eq(user.email, email) : eq(user.id, userId!));
  if (!account) throw new Error(`User not found: ${email ?? userId}`);

  const [target] = await db().select({ id: role.id }).from(role).where(eq(role.name, roleName));
  if (!target) throw new Error(`Role not found: ${roleName}. Run pnpm rbac:init first.`);

  const days = expiresDays ? Number(expiresDays) : undefined;
  if (days !== undefined && !(days > 0)) throw new Error('--expires-days must be a positive number');
  const expiresAt = days ? new Date(Date.now() + days * 86_400_000) : null;

  const [existing] = await db()
    .select({ id: userRole.id })
    .from(userRole)
    .where(and(eq(userRole.userId, account.id), eq(userRole.roleId, target.id)));
  if (existing) {
    await db().update(userRole).set({ expiresAt }).where(eq(userRole.id, existing.id));
  } else {
    await db().insert(userRole).values({ id: getUuid(), userId: account.id, roleId: target.id, expiresAt });
  }
  console.log(
    `${account.email} has role ${roleName}${expiresAt ? ` until ${expiresAt.toISOString()}` : ''}${existing ? ' (updated)' : ''}`
  );
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
