import { z } from 'zod';

import { respData, respErr } from '@/shared/lib/resp';
import { getUserInfo } from '@/shared/models/user';
import { deleteAccount } from '@/shared/services/account-deletion';

const Body = z.object({
  confirmEmail: z.string().trim().min(1),
});

/**
 * 删除当前账号(/settings/security)。确认方式 = 把自己的邮箱原样打一遍
 * 不用密码做门槛。会话本身已经证明是本人。
 */
export async function POST(req: Request) {
  try {
    const user = await getUserInfo();
    if (!user) {
      return respErr('no auth, please sign in');
    }

    const parsed = Body.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      return respErr('invalid params');
    }
    if (
      parsed.data.confirmEmail.toLowerCase() !==
      String(user.email || '').toLowerCase()
    ) {
      return respErr('email does not match');
    }

    await deleteAccount(user.id);
    console.log(`[account] deleted account ${user.id}`);

    return respData({ deleted: true });
  } catch (e) {
    console.error('[account] delete account failed:', e);
    return respErr('delete account failed');
  }
}
