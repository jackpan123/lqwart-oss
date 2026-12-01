/**
 * Upscale Video 模型池(0104,LQW-45):
 *
 * ① 纯函数 projectUpscaleCatalog:池里只有 vCube 主条(routeSlug `byte-plus-vod`,
 *    帧率的分档价铺进 creditsByVariant,没给档的回落 = 最贵档(fail-closed);
 *    影子条闸不过时整键不给,工作台据此把 Pro 回落 Standard;
 * ② PGlite 真迁移链(0032 → 0104):走 fetchUpscaleCatalog 的真查询(loadToolRows
 *    必须取 variant 列 —— #538 的教训),池里的价与迁移逐值对;FlashVSR 置 hidden 后
 *    不在池里,也不再被单模型投影捡回来。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { projectUpscaleCatalog } from '@/shared/models/video-catalog';

import { createKernelTestDb, type KernelTestDb } from '../kernel/helpers';

let testDb: KernelTestDb;
vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));

const NOW = new Date('2026-09-30T12:00:00Z');
const PAST = new Date('2026-09-23T00:00:00Z');

const MAIN_PRICES: Record<string, number> = {
  '1080p@30fps': 18,
  '1080p@60fps': 36,
  '2k@30fps': 36,
  '2k@60fps': 54,
  '4k@30fps': 54,
  '4k@60fps': 89,
};
const PRO_PRICES: Record<string, number> = {
  '1080p@30fps': 107,
  '1080p@60fps': 213,
  '2k@30fps': 213,
  '2k@60fps': 425,
  '4k@30fps': 425,
  '4k@60fps': 849,
};

const MODELS = [
  {
    id: 'flashvsr-upscale',
    displayName: 'FlashVSR',
    capabilities: '{"upscale":true}',
    status: 'hidden',
  },
  {
    id: 'byteplus-vcube',
    displayName: 'BytePlus vCube',
    capabilities: '{"upscale":true}',
    status: 'live',
  },
  {
    id: 'byteplus-vcube-pro',
    displayName: 'BytePlus vCube',
    capabilities: '{"upscale":true}',
    status: 'live',
  },
];
const rowsOf = (id: string, table: Record<string, number>) =>
  Object.entries(table).map(([variant, credits]) => ({
    canonicalModelId: id,
    credits,
    unit: 'second',
    variant,
    effectiveAt: PAST,
  }));
const PRICES = [
  {
    canonicalModelId: 'flashvsr-upscale',
    credits: 195,
    unit: 'job',
    variant: null,
    effectiveAt: new Date('2026-08-20T00:00:00Z'),
  },
  ...rowsOf('byteplus-vcube', MAIN_PRICES),
  ...rowsOf('byteplus-vcube-pro', PRO_PRICES),
];
const ROUTES = MODELS.map((m) => ({
  canonicalModelId: m.id,
  constraints: '["upscale"]',
  priority: 55,
}));

describe('projectUpscaleCatalog(纯函数)', () => {
  it('池里只有 vCube 主条;Pro 影子条挂在 pro 上;分档价 = 分辨率 × 帧率', () => {
    const pool = projectUpscaleCatalog(MODELS, PRICES, ROUTES, NOW);
    expect(pool).toHaveLength(1);
    const [vcube] = pool;
    expect(vcube).toMatchObject({
      slug: 'byteplus-vcube',
      name: 'BytePlus vCube',
      routeSlug: 'byte-plus-vod',
      flags: ['New'],
      tagline: 'Video model',
      order: 0,
      unit: 'second',
      // 没给档的回落 = 最贵那档(4k@60fps),与内核 fail-closed 同一份规则。
      credits: 89,
      creditsByVariant: MAIN_PRICES,
    });
    expect(vcube.pro).toEqual({
      slug: 'byteplus-vcube-pro',
      credits: 849,
      unit: 'second',
      creditsByVariant: PRO_PRICES,
    });
    // 选择器形态:不摆时长 / 分辨率芯片(档位在三张设置卡里)。
    expect(vcube.durations).toEqual([]);
    expect(vcube.resolutions).toEqual([]);
  });

  it('Pro 影子条闸不过(缺价 / 缺路由)→ 整键不给,主条照常上架', () => {
    const noProPrice = PRICES.filter(
      (p) => p.canonicalModelId !== 'byteplus-vcube-pro'
    );
    const [a] = projectUpscaleCatalog(MODELS, noProPrice, ROUTES, NOW);
    expect(a.slug).toBe('byteplus-vcube');
    expect(a.pro).toBeUndefined();
    const noProRoute = ROUTES.filter(
      (r) => r.canonicalModelId !== 'byteplus-vcube-pro'
    );
    const [b] = projectUpscaleCatalog(MODELS, PRICES, noProRoute, NOW);
    expect(b.pro).toBeUndefined();
  });

  it('FlashVSR 不进池(不在装饰表;0104 置 hidden)', () => {
    const live = MODELS.map((m) => ({ ...m, status: 'live' }));
    expect(
      projectUpscaleCatalog(live, PRICES, ROUTES, NOW).map((m) => m.slug)
    ).toEqual(['byteplus-vcube']);
  });
});

describe('fetchUpscaleCatalog(PGlite 真迁移链)', () => {
  beforeEach(async () => {
    ({ db: testDb } = await createKernelTestDb());
  });

  it('真查询投影:池一条 vCube,主条 / Pro 影子条逐档价与 0104 逐值对', async () => {
    const { fetchUpscaleCatalog } = await import(
      '@/shared/models/video-catalog'
    );
    const pool = await fetchUpscaleCatalog();
    expect(pool.map((m) => [m.slug, m.routeSlug, m.name])).toEqual([
      ['byteplus-vcube', 'byte-plus-vod', 'BytePlus vCube'],
    ]);
    const [vcube] = pool;
    expect(vcube.unit).toBe('second');
    // variant 列真取到了:分档价按键齐全,回落价是最贵档而不是平手行。
    expect(vcube.creditsByVariant).toEqual(MAIN_PRICES);
    expect(vcube.credits).toBe(89);
    expect(vcube.pro).toEqual({
      slug: 'byteplus-vcube-pro',
      credits: 849,
      unit: 'second',
      creditsByVariant: PRO_PRICES,
    });
  });

  it('FlashVSR 已下架:单模型投影不再给出 video.upscale 的任何一条 hidden 模型', async () => {
    const { fetchVideoToolModels } = await import(
      '@/shared/models/video-catalog'
    );
    const tools = await fetchVideoToolModels(['video.upscale']);
    expect(tools.get('video.upscale')?.slug).not.toBe('flashvsr-upscale');
  });
});
