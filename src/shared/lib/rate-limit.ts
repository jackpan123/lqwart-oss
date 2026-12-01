import { cacheFromEnv, type CachePort } from '@/shared/lib/cache/port';
import { md5 } from '@/shared/lib/hash';

/**
 * "At most one request per interval" limiter, keyed by endpoint + client.
 *
 * With Upstash credentials in the environment the window lives in Redis
 * (SET NX PX), so every Worker isolate and server instance shares it. Without
 * them, or when Redis errors, it falls back to an in-process map — a weaker,
 * per-instance limit, but limiting must never turn into an outage.
 */
export type MinIntervalOptions = {
  intervalMs: number;
  /** Separates endpoints that would otherwise share a key. */
  keyPrefix?: string;
  /** Narrows the key further, e.g. to a user id. */
  extraKey?: string;
};

declare global {
  // eslint-disable-next-line no-var
  var __minIntervalRateLimitStore: Map<string, number> | undefined;
}

function localWindows(): Map<string, number> {
  return (globalThis.__minIntervalRateLimitStore ??= new Map());
}

function clientIp(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return forwarded || request.headers.get('cf-connecting-ip') || request.headers.get('x-real-ip') || '';
}

function windowKey(request: Request, opts: MinIntervalOptions): string {
  const cookie = request.headers.get('cookie');
  return [
    opts.keyPrefix || 'min-interval',
    request.method,
    new URL(request.url).pathname,
    clientIp(request),
    cookie ? md5(cookie) : 'no-cookie',
    ...(opts.extraKey ? [opts.extraKey] : []),
  ].join('|');
}

// undefined = not probed yet; null = no Redis configured.
let redis: CachePort | null | undefined;

function sharedStore(): CachePort | null {
  if (redis === undefined) redis = cacheFromEnv(process.env);
  return redis;
}

/** Test seam: a CachePort or null pins the backend; undefined re-reads the environment. */
export function __setCacheForTest(cache: CachePort | null | undefined): void {
  redis = cache;
}

function tooManyRequests(retryAfterSeconds: number): Response {
  return Response.json(
    { error: 'too_many_requests', message: `Please retry after ${retryAfterSeconds}s.` },
    { status: 429, headers: { 'cache-control': 'no-store', 'retry-after': String(retryAfterSeconds) } }
  );
}

/** Returns a 429 response when the caller is inside its window, otherwise null (and opens a new window). */
export async function enforceMinIntervalRateLimit(
  request: Request,
  opts: MinIntervalOptions
): Promise<Response | null> {
  const intervalMs = Math.max(0, Number(opts.intervalMs) || 0);
  if (!intervalMs) return null;
  const key = windowKey(request, opts);

  const store = sharedStore();
  if (store) {
    try {
      if (await store.setNxPx(`rl:${key}`, '1', intervalMs)) return null;
      // pttl can be negative when the key expires between the two calls; clamp to 1s.
      return tooManyRequests(Math.max(1, Math.ceil((await store.pttl(`rl:${key}`)) / 1000)));
    } catch (error) {
      console.warn('[rate-limit] Redis unavailable, using the in-process limiter', error);
    }
  }

  const windows = localWindows();
  const now = Date.now();
  const opened = windows.get(key);
  if (opened !== undefined && now >= opened && now - opened < intervalMs) {
    return tooManyRequests(Math.max(1, Math.ceil((intervalMs - (now - opened)) / 1000)));
  }
  windows.set(key, now);
  return null;
}
