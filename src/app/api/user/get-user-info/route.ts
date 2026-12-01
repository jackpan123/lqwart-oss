import { PERMISSIONS } from '@/core/rbac';
import { respData, respErr } from '@/shared/lib/resp';
import { mark, record, runWithTiming, withServerTiming } from '@/shared/lib/server-timing';
import { getCreditSummary } from '@/shared/models/credit';
import { getActiveOwner, getUserInfo } from '@/shared/models/user';
import { hasPermission } from '@/shared/services/rbac';

/**
 * Signed-in user's profile for the client: account fields, admin flag, the
 * credit summary of the active owner (personal account or workspace) and which
 * owner is active.
 */
async function readProfile() {
  try {
    const user = await mark('user', () => getUserInfo());
    if (!user) return respErr('no auth, please sign in');

    const ownerPromise = mark('owner_lookup', () => getActiveOwner());
    const [isAdmin, owner, summary] = await Promise.all([
      mark('permissions', () => hasPermission(user.id, PERMISSIONS.ADMIN_ACCESS)),
      ownerPromise,
      ownerPromise.then((o) => mark('credits', () => getCreditSummary(o ?? user.id))),
    ]);

    return respData({
      ...user,
      isAdmin,
      credits: {
        remainingCredits: summary.availableCredits,
        balanceCredits: summary.balanceCredits,
        heldCredits: summary.heldCredits,
        availableCredits: summary.availableCredits,
      },
      activeOwner: owner
        ? { ownerType: owner.ownerType, ownerId: owner.ownerId, role: owner.role }
        : null,
    });
  } catch (e) {
    console.error('get user info failed:', e);
    return respErr('get user info failed');
  }
}

export async function POST(_req: Request) {
  return runWithTiming(async () => {
    const start = performance.now();
    const response = await readProfile();
    record('total', performance.now() - start);
    return withServerTiming(response);
  });
}
