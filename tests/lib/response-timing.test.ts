import {
  measureResponse,
  traceCache,
  traceRead,
} from '@/platform/performance/response-timing';
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => vi.restoreAllMocks());

describe('production response diagnostics', () => {
  it('returns headers before streaming completes and preserves content, cookies and redirect', async () => {
    const log = vi.spyOn(console, 'info').mockImplementation(() => {});
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        controller = c;
      },
    });
    const response = await measureResponse(
      new Request('https://example.com/home?secret=hidden'),
      async () =>
        new Response(body, {
          status: 200,
          headers: {
            'set-cookie': 'session=private; HttpOnly',
            'server-timing': 'cfg;dur=12.3',
            location: '/private',
          },
        })
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('set-cookie')).toBe(
      'session=private; HttpOnly'
    );
    expect(response.headers.get('location')).toBe('/private');
    expect(response.headers.get('server-timing')).toContain('cfg;dur=12.3');
    expect(response.headers.get('server-timing')).toContain(
      'worker_response;dur='
    );
    expect(
      log.mock.calls.some(([event]) => event.phase === 'response-header')
    ).toBe(true);
    expect(log.mock.calls.some(([event]) => event.phase === 'first-byte')).toBe(
      false
    );
    controller.enqueue(new TextEncoder().encode('hello'));
    controller.close();
    expect(await response.text()).toBe('hello');
    expect(
      log.mock.calls.filter(([event]) => event.phase === 'first-byte')
    ).toHaveLength(1);
    expect(JSON.stringify(log.mock.calls)).not.toMatch(
      /hidden|session=private|\/private/
    );
  });

  it('leaves unrelated URLs and bodyless responses intact', async () => {
    const log = vi.spyOn(console, 'info').mockImplementation(() => {});
    const asset = new Response('asset');
    expect(
      await measureResponse(
        new Request('https://example.com/_next/static/a.js'),
        async () => asset
      )
    ).toBe(asset);
    const redirect = await measureResponse(
      new Request('https://example.com/suite/create-image'),
      async () =>
        new Response(null, {
          status: 307,
          headers: { location: '/suite/create-image/nano-banana-2' },
        })
    );
    expect(redirect.status).toBe(307);
    expect(redirect.body).toBeNull();
    expect(
      log.mock.calls.filter(([event]) => event.phase === 'first-byte')
    ).toHaveLength(0);
  });

  it('keeps handler and stream failures observable without logging their contents', async () => {
    const log = vi.spyOn(console, 'info').mockImplementation(() => {});
    const failure = new Error('private credentials');
    await expect(
      measureResponse(new Request('https://example.com/home'), async () => {
        throw failure;
      })
    ).rejects.toBe(failure);
    const response = await measureResponse(
      new Request('https://example.com/home'),
      async () =>
        new Response(
          new ReadableStream({
            start(c) {
              c.error(failure);
            },
          })
        )
    );
    await expect(response.text()).rejects.toBe(failure);
    expect(JSON.stringify(log.mock.calls)).not.toContain('private credentials');
  });

  it('traces cache reads with their original receiver and never logs keys or values', async () => {
    const log = vi.spyOn(console, 'info').mockImplementation(() => {});
    class Cache {
      #value = 'private data';
      name = 'cache';
      async get(_key: string) {
        return this.#value;
      }
      async set(_key: string, value: string) {
        this.#value = value;
      }
    }
    const cache = traceCache(new Cache(), 'r2');
    await cache.set('secret key', 'next private data');
    expect(await cache.get('secret key')).toBe('next private data');
    expect(cache.name).toBe('cache');
    expect(log).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(log.mock.calls)).not.toMatch(
      /secret key|private data/
    );
  });

  it('preserves read rejection and records only fixed stage metadata', async () => {
    const log = vi.spyOn(console, 'info').mockImplementation(() => {});
    const failure = new Error('secret SQL');
    await expect(
      traceRead('image.catalog', async () => {
        throw failure;
      })
    ).rejects.toBe(failure);
    expect(log.mock.calls[0][0]).toMatchObject({
      kind: 'lqwart-perf',
      phase: 'read',
      stage: 'image.catalog',
      outcome: 'error',
    });
    expect(JSON.stringify(log.mock.calls)).not.toContain('secret SQL');
  });
});
