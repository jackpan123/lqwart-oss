import { toNextJsHandler } from 'better-auth/next-js';

import { getAuth } from '@/core/auth';
import { isCloudflareWorker } from '@/shared/lib/env';
import { enforceMinIntervalRateLimit } from '@/shared/lib/rate-limit';

/** Session polling storms are cut to one get-session per client per interval (default 800 ms). */
function limitSessionPolling(request: Request) {
  if (isCloudflareWorker || !new URL(request.url).pathname.endsWith('/api/auth/get-session')) return null;
  return enforceMinIntervalRateLimit(request, {
    intervalMs: Number(process.env.AUTH_GET_SESSION_MIN_INTERVAL_MS) || 800,
    keyPrefix: 'auth-get-session',
  });
}

async function handle(request: Request, method: 'GET' | 'POST') {
  const limited = await limitSessionPolling(request);
  if (limited) return limited;
  const handlers = toNextJsHandler((await getAuth()).handler);
  return handlers[method](request);
}

export const GET = (request: Request) => handle(request, 'GET');
export const POST = (request: Request) => handle(request, 'POST');
