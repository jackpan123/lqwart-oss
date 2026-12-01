import { and, eq } from 'drizzle-orm';

import { db } from '@/core/db';
import { account } from '@/config/db/schema';

/** better-auth 把邮箱密码登录存成 provider_id='credential' 的 account 行。 */
export async function hasCredentialAccount(userId: string): Promise<boolean> {
  const [row] = await db()
    .select({ id: account.id })
    .from(account)
    .where(and(eq(account.userId, userId), eq(account.providerId, 'credential')))
    .limit(1);
  return !!row;
}
