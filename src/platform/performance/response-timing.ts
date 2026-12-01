/** Fixed labels only: never include URLs, cache keys, accounts or query values. */
type ReadStage =
  | 'image.owner'
  | 'image.catalog'
  | 'image.credits'
  | 'video.gate'
  | 'video.catalog'
  | 'video.runtime-catalog'
  | 'catalog.image-query'
  | 'catalog.image-retry';
type CacheLayer = 'r2' | 'regional' | 'tag';

function elapsed(start: number) {
  return Math.max(0, Date.now() - start);
}

export async function traceRead<T>(
  stage: ReadStage,
  read: () => Promise<T>
): Promise<T> {
  const start = Date.now();
  let outcome = 'ok';
  try {
    return await read();
  } catch (error) {
    outcome = 'error';
    throw error;
  } finally {
    console.info({
      kind: 'lqwart-perf',
      phase: 'read',
      stage,
      ms: elapsed(start),
      outcome,
    });
  }
}

const CACHE_READS = new Set([
  'get',
  'getLastRevalidated',
  'hasBeenRevalidated',
  'isStale',
]);

/** Preserve the adapter's receiver (including private fields) and all mutations. */
export function traceCache<T extends object>(cache: T, layer: CacheLayer): T {
  return new Proxy(cache, {
    get(target, property) {
      const value = Reflect.get(target, property, target);
      if (typeof value !== 'function') return value;
      if (typeof property !== 'string' || !CACHE_READS.has(property))
        return value.bind(target);
      return async (...args: unknown[]) => {
        const start = Date.now();
        let outcome = 'error';
        try {
          const result = await value.apply(target, args);
          outcome =
            typeof result === 'boolean'
              ? String(result)
              : result == null
                ? 'miss'
                : 'hit';
          return result;
        } finally {
          console.info({
            kind: 'lqwart-perf',
            phase: 'cache',
            layer,
            operation: property,
            ms: elapsed(start),
            outcome,
          });
        }
      };
    },
  });
}

function routeLabel(request: Request): string | null {
  const path =
    new URL(request.url).pathname.replace(/^\/(en|zh)(?=\/|$)/, '') || '/';
  const fixed = [
    '/',
    '/home',
    '/blog',
    '/docs',
    '/pricing',
    '/suite/create-image',
    '/suite/create-video',
    '/suite/director',
    '/suite/world',
    '/api/version',
    '/api/config/get-configs',
    '/api/user/get-user-info',
    '/api/user/get-user-credits',
    '/api/auth/get-session',
  ];
  if (fixed.includes(path)) return path;
  if (/^\/suite\/create-image\/[^/]+$/.test(path))
    return '/suite/create-image/[model]';
  if (/^\/suite\/create-video\/[^/]+$/.test(path))
    return '/suite/create-video/[model]';
  return null;
}

export async function measureResponse(
  request: Request,
  fetch: () => Promise<Response>
): Promise<Response> {
  const route = routeLabel(request);
  if (!route) return fetch();
  const ray = request.headers.get('cf-ray');
  const requestId =
    ray && /^[a-f0-9]{16,32}(?:-[A-Z]{3})?$/i.test(ray) ? ray : undefined;
  const start = Date.now();
  let response: Response;
  try {
    response = await fetch();
  } catch (error) {
    console.info({
      kind: 'lqwart-perf',
      phase: 'response-error',
      requestId,
      route,
      ms: elapsed(start),
    });
    throw error;
  }
  // Upgrade responses cannot be reconstructed as a regular HTTP Response.
  if (response.status === 101) return response;
  const ms = elapsed(start);
  const segments: Record<string, number> = {};
  const serverTiming = response.headers.get('server-timing') ?? '';
  for (const match of serverTiming.matchAll(
    /(?:^|,\s*)(cfg|session|user|permissions|owner_lookup|credits|subscription|configs|auth_handler|total);dur=(\d+(?:\.\d+)?)/g
  )) {
    segments[match[1]] = Number(match[2]);
  }
  console.info({
    kind: 'lqwart-perf',
    phase: 'response-header',
    requestId,
    route,
    status: response.status,
    ms,
    segments,
    cache: response.headers.get('x-opennext-cache'),
  });
  const headers = new Headers(response.headers);
  headers.append('server-timing', `worker_response;dur=${ms}`);
  let first = true;
  const body =
    response.body?.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          if (first && chunk.byteLength) {
            first = false;
            console.info({
              kind: 'lqwart-perf',
              phase: 'first-byte',
              requestId,
              route,
              status: response.status,
              ms: elapsed(start),
            });
          }
          controller.enqueue(chunk);
        },
      })
    ) ?? null;
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
