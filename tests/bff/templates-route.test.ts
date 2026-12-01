/**
 * /api/templates 两条只读路由(PGlite 基座,不起 Next 服务)。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import * as schema from '@/config/db/schema.postgres';

import { createKernelTestDb, type KernelTestDb } from '../kernel/helpers';

let testDb: KernelTestDb;
vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));
vi.stubEnv('NEXT_PUBLIC_MEDIA_BASE_URL', 'https://media.test');

const listRoute = await import('@/app/api/templates/route');
const introRoute = await import('@/app/api/templates/intro/route');

beforeEach(async () => {
  ({ db: testDb } = await createKernelTestDb());
  await testDb.insert(schema.template).values([
    { id: 'a', resourceType: 'video', tool: 'text-to-video', sortOrder: 2, content: { cover: { r2Key: 'k/a.webp', width: 10, height: 10 } } },
    { id: 'b', resourceType: 'video', tool: 'motion-sync', sortOrder: 1, content: { cover: { r2Key: 'k/b.webp', width: 10, height: 10 } } },
    { id: 'c', resourceType: 'image', tool: 'text-to-image', sortOrder: 1, content: { cover: { r2Key: 'k/c.webp', width: 10, height: 10 } } },
  ]);
  await testDb.insert(schema.templateToolIntro).values({
    tool: 'text-to-video', title: 'Text to Video', description: 'd', previewVideoR2Key: 'k/intro.mp4',
  });
});

const get = (url: string) => listRoute.GET(new Request(`https://x.test${url}`));

describe('GET /api/templates', () => {
  it('按 resourceType + tool 过滤,带缓存头,形状 {items,nextCursor,hasMore}', async () => {
    const res = await get('/api/templates?resourceType=video&tool=text-to-video,motion-sync&pageSize=1');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('s-maxage=60');
    const body = await res.json();
    expect(body.items.map((i: { id: string }) => i.id)).toEqual(['a']);
    expect(body.hasMore).toBe(true);
    expect(typeof body.nextCursor).toBe('string');
    expect(body.items[0].poster).toBe('https://media.test/k/a.webp');
    const res2 = await get(`/api/templates?resourceType=video&pageSize=1&cursor=${body.nextCursor}`);
    expect((await res2.json()).items.map((i: { id: string }) => i.id)).toEqual(['b']);
  });

  it('参数校验:resourceType 缺/非法、tool 不在词表、pageSize 越界、坏 cursor → 400', async () => {
    expect((await get('/api/templates')).status).toBe(400);
    expect((await get('/api/templates?resourceType=audio')).status).toBe(400);
    expect((await get('/api/templates?resourceType=video&tool=nope')).status).toBe(400);
    expect((await get('/api/templates?resourceType=video&pageSize=500')).status).toBe(400);
    expect((await get('/api/templates?resourceType=video&cursor=%%%')).status).toBe(400);
  });
});

describe('GET /api/templates/intro', () => {
  it('有则返回投影,无则 intro:null;缺 tool 400', async () => {
    const ok = await introRoute.GET(new Request('https://x.test/api/templates/intro?tool=text-to-video'));
    expect(await ok.json()).toEqual({ intro: { tool: 'text-to-video', title: 'Text to Video', description: 'd', previewVideoUrl: 'https://media.test/k/intro.mp4' } });
    const none = await introRoute.GET(new Request('https://x.test/api/templates/intro?tool=create-pano'));
    expect(await none.json()).toEqual({ intro: null });
    expect((await introRoute.GET(new Request('https://x.test/api/templates/intro'))).status).toBe(400);
  });
});
