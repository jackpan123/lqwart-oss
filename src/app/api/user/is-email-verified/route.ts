import { enforceMinIntervalRateLimit } from '@/shared/lib/rate-limit';
import { respData, respErr } from '@/shared/lib/resp';
import { isEmailVerified } from '@/shared/models/user';

/**
 * Lets the "check your inbox" screen notice a verification finished in another
 * browser. Rate-limited per client to keep it from being used to probe addresses.
 */
export async function POST(request: Request) {
  const limited = await enforceMinIntervalRateLimit(request, { intervalMs: 2000, keyPrefix: 'email-verified' });
  if (limited) return limited;

  const body = await request.json().catch(() => null);
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (!email) return respErr('email is required');

  try {
    return respData({ emailVerified: await isEmailVerified(email) });
  } catch (error) {
    console.error('[is-email-verified]', error);
    return respErr('could not check the address');
  }
}
