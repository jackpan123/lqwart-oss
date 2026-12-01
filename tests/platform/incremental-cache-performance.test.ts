import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
});

it('serves a regional hit before R2 refresh completes and retains tag validation', async () => {
  const entries = new Map<string, Response>();
  const background: Promise<unknown>[] = [];
  const value = {
    type: 'fetch' as const,
    data: {
      headers: {},
      body: 'original',
      status: 200,
      url: 'https://example.invalid',
    },
    revalidate: 3600,
    tags: ['configs'],
  };
  const refreshedValue = { ...value, data: { ...value.data, body: 'updated' } };
  const object = (data: typeof value) => ({
    uploaded: new Date(1000),
    json: async () => data,
  });
  let finishRefresh!: (value: ReturnType<typeof object>) => void;
  const pendingRefresh = new Promise<ReturnType<typeof object>>((resolve) => {
    finishRefresh = resolve;
  });
  let reads = 0;
  vi.stubGlobal('nextVersion', '16.2.10');
  vi.stubGlobal('caches', {
    open: async () => ({
      match: async (key: string) => entries.get(key)?.clone(),
      put: async (key: string, response: Response) => {
        entries.set(key, response.clone());
      },
      delete: async (key: string) => entries.delete(key),
    }),
  });
  vi.stubGlobal(Symbol.for('__cloudflare-context__'), {
    env: {
      NEXT_INC_CACHE_R2_BUCKET: {
        get: async () => (++reads === 1 ? object(value) : pendingRefresh),
      },
    },
    ctx: { waitUntil: (promise: Promise<unknown>) => background.push(promise) },
  });

  const { default: config } = await import('../../open-next.config');
  const resolveCache = config.default?.override?.incrementalCache;
  if (typeof resolveCache !== 'function')
    throw new Error('cache resolver missing');
  const cache = await resolveCache();
  const cold = await cache.get('performance-probe', 'fetch');
  expect(cold?.value).toEqual(value);
  await Promise.all(background.splice(0));

  let servedBeforeRefresh = false;
  const hot = cache.get('performance-probe', 'fetch').then((entry) => {
    servedBeforeRefresh = true;
    return entry;
  });
  try {
    // R2 remains unresolved throughout this assertion. This verifies the
    // dependency on I/O, rather than comparing noisy elapsed milliseconds.
    await vi.waitFor(() => expect(servedBeforeRefresh).toBe(true), {
      timeout: 500,
    });
    const hit = await hot;
    expect(hit?.value).toEqual(value);
    expect(hit?.shouldBypassTagCache).toBe(false);
    expect(reads).toBe(2); // refresh still runs, but outside the response path
    const stored = [...entries.values()][0];
    expect(stored.headers.get('cache-control')).toBe('max-age=60');
  } finally {
    finishRefresh(object(refreshedValue));
    await hot;
    await Promise.all(background.splice(0));
  }
  const refreshed = await [...entries.values()][0].clone().json();
  expect(refreshed.value).toEqual(refreshedValue);
});
