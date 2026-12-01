/**
 * Extend Video 模型池(0102,LQW-61):
 *
 *    creditsByVariant;缺价 / 缺路由的不上架(四道闸);
 * ② Director 的 Extend 动作钉 grok-extend-video:projectVideoToolModel('video.extend')
 *    不随行序漂到新上的两条(它的面板只有 2–10 s 滑杆,自 0106 起按秒报价);
 * ③ PGlite 真迁移链(0032 → 0052 → 0102 → 0106):真表投影出的池正好三条,价与迁移逐值对
 *    (FLUX 720p 619 / 1080p 796、LTX 160、Grok 107 / 秒)—— 「前端显示的 = 内核会受理的」;
 * ④ LQW-196:0106 的按秒行(effective_at 更晚)取代 0052 的 708 / 次,单位随行换成 second。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  projectExtendVideoCatalog,
  projectVideoToolModel,
} from '@/shared/models/video-catalog';

import { createKernelTestDb, type KernelTestDb } from '../kernel/helpers';

let testDb: KernelTestDb;
vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));

const NOW = new Date('2026-09-30T12:00:00Z');
const PAST = new Date('2026-09-29T00:00:00Z');
const OLDER = new Date('2026-08-20T00:00:00Z');

// 行序故意把新上的两条放在 grok 前面:单模型投影若按行序取,就会漂走。
const MODELS = [
  {
    id: 'flux-3-video-extend',
    displayName: 'FLUX 3 Video',
    capabilities: '{"extend":true}',
    status: 'live',
  },
  {
    id: 'ltx-2.3-extend',
    displayName: 'LTX 2.3',
    capabilities: '{"extend":true}',
    status: 'live',
  },
  {
    id: 'grok-extend-video',
    displayName: 'Grok Imagine Extend',
    capabilities: '{"extend":true}',
    status: 'live',
  },
];
const PRICES = [
  {
    canonicalModelId: 'flux-3-video-extend',
    credits: 619,
    unit: 'second',
    variant: '720p',
    effectiveAt: PAST,
  },
  {
    canonicalModelId: 'flux-3-video-extend',
    credits: 796,
    unit: 'second',
    variant: '1080p',
    effectiveAt: PAST,
  },
  {
    canonicalModelId: 'ltx-2.3-extend',
    credits: 160,
    unit: 'second',
    variant: null,
    effectiveAt: PAST,
  },
  {
    canonicalModelId: 'grok-extend-video',
    credits: 708,
    unit: 'job',
    effectiveAt: OLDER,
  },
  // 0106(LQW-196):同为不分档,effective_at 更晚 → 取代上面那行。
  {
    canonicalModelId: 'grok-extend-video',
    credits: 107,
    unit: 'second',
    variant: null,
    effectiveAt: PAST,
  },
];
const ROUTES = MODELS.map((m) => ({
  canonicalModelId: m.id,
  constraints: '["extend"]',
  priority: 55,
}));

describe('projectExtendVideoCatalog(纯函数)', () => {
  it('三条按设计稿相对位次排,routeSlug 逐字,FLUX 分档价随模型进前端', () => {
    const pool = projectExtendVideoCatalog(MODELS, PRICES, ROUTES, NOW);
    expect(
      pool.map((m) => ({
        slug: m.slug,
        name: m.name,
        routeSlug: m.routeSlug,
        credits: m.credits,
        unit: m.unit,
        creditsByVariant: m.creditsByVariant,
      }))
    ).toEqual([
      {
        slug: 'flux-3-video-extend',
        name: 'FLUX 3 Video',
        routeSlug: 'flux-3-video',
        // 没给档的回落 = 最贵那档(fail-closed,与内核 pickVariantPrice 同一份规则)。
        credits: 796,
        unit: 'second',
        creditsByVariant: { '720p': 619, '1080p': 796 },
      },
      {
        slug: 'ltx-2.3-extend',
        name: 'LTX 2.3',
        routeSlug: 'ltx2-3',
        credits: 160,
        unit: 'second',
        creditsByVariant: undefined,
      },
      {
        slug: 'grok-extend-video',
        name: 'Grok Imagine Extend',
        routeSlug: 'grok-imagine',
        credits: 107,
        unit: 'second',
        creditsByVariant: undefined,
      },
    ]);
  });

  it('逐模型形态:FLUX 5–20 s / 720p‖1080p / 画幅 auto…9:16 默认 16:9 / 音轨默认开 / 提示词必填;LTX 2/4/6/8/10', () => {
    const [flux, ltx, grok] = projectExtendVideoCatalog(
      MODELS,
      PRICES,
      ROUTES,
      NOW
    );
    expect(flux.durations).toEqual([
      5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20,
    ]);
    expect(flux.durations).not.toContain('auto');
    expect(flux.resolutions).toEqual(['720p', '1080p']);
    expect(flux.t2vAspectRatios).toEqual([
      'auto',
      '21:9',
      '2:1',
      '16:9',
      '4:3',
      '1:1',
      '3:4',
      '9:16',
    ]);
    expect(flux.t2vAspectDefault).toBe('16:9');
    expect(flux.audio).toBe(true);
    expect(flux.audioDefault).toBe(true);
    expect(flux.promptRequired).toBe(true);
    expect(ltx.durations).toEqual([2, 4, 6, 8, 10]);
    expect(ltx.resolutions).toEqual([]);
    expect(ltx.audio).toBe(false);
    expect(grok.durations).toEqual([]);
  });

  it('四道闸:缺价 / 缺路由 / 非 live 的不上架', () => {
    const noLtxPrice = PRICES.filter(
      (p) => p.canonicalModelId !== 'ltx-2.3-extend'
    );
    expect(
      projectExtendVideoCatalog(MODELS, noLtxPrice, ROUTES, NOW).map(
        (m) => m.slug
      )
    ).toEqual(['flux-3-video-extend', 'grok-extend-video']);
    const noFluxRoute = ROUTES.filter(
      (r) => r.canonicalModelId !== 'flux-3-video-extend'
    );
    expect(
      projectExtendVideoCatalog(MODELS, PRICES, noFluxRoute, NOW).map(
        (m) => m.slug
      )
    ).toEqual(['ltx-2.3-extend', 'grok-extend-video']);
    const retired = MODELS.map((m) =>
      m.id === 'grok-extend-video' ? { ...m, status: 'retired' } : m
    );
    expect(
      projectExtendVideoCatalog(retired, PRICES, ROUTES, NOW).map((m) => m.slug)
    ).toEqual(['flux-3-video-extend', 'ltx-2.3-extend']);
  });
});

describe('Director 的 Extend 钉 grok-extend-video(LQW-61)', () => {
  it('projectVideoToolModel(video.extend) 不随行序取新上的两条', () => {
    expect(
      projectVideoToolModel('video.extend', MODELS, PRICES, ROUTES, NOW)
    ).toEqual({
      slug: 'grok-extend-video',
      name: 'Grok Imagine Extend',
      credits: 107,
      unit: 'second',
    });
  });

  it('LQW-196:只有 0052 的 708 / 次时仍是按单(回滚 0106 的形状),有 0106 行即换成按秒', () => {
    const beforeMigration = PRICES.filter(
      (p) => !(p.canonicalModelId === 'grok-extend-video' && p.unit === 'second')
    );
    expect(
      projectVideoToolModel('video.extend', MODELS, beforeMigration, ROUTES, NOW)
    ).toMatchObject({ credits: 708, unit: 'job' });
    // 0106 行写未来 = 还没生效:价签不许提前换。
    const future = PRICES.map((p) =>
      p.canonicalModelId === 'grok-extend-video' && p.unit === 'second'
        ? { ...p, effectiveAt: new Date('2026-10-01T00:00:00Z') }
        : p
    );
    expect(
      projectVideoToolModel('video.extend', MODELS, future, ROUTES, NOW)
    ).toMatchObject({ credits: 708, unit: 'job' });
  });

  it('grok 不在架时宁可空,也不落到 FLUX / LTX', () => {
    const withoutGrok = MODELS.filter((m) => m.id !== 'grok-extend-video');
    expect(
      projectVideoToolModel('video.extend', withoutGrok, PRICES, ROUTES, NOW)
    ).toBeNull();
  });
});

describe('fetchExtendVideoCatalog(PGlite 真迁移链)', () => {
  beforeEach(async () => {
    ({ db: testDb } = await createKernelTestDb());
  });

  it('真表投影:池三条、价与 0102 / 0106 逐值对;Director 单模型投影是 grok 107 / 秒', async () => {
    const { fetchExtendVideoCatalog, fetchVideoToolModels } = await import(
      '@/shared/models/video-catalog'
    );
    const pool = await fetchExtendVideoCatalog();
    expect(pool.map((m) => [m.slug, m.routeSlug, m.name])).toEqual([
      ['flux-3-video-extend', 'flux-3-video', 'FLUX 3 Video'],
      ['ltx-2.3-extend', 'ltx2-3', 'LTX 2.3'],
      ['grok-extend-video', 'grok-imagine', 'Grok Imagine Extend'],
    ]);
    const [flux, ltx, grok] = pool;
    expect(flux.unit).toBe('second');
    expect(flux.creditsByVariant).toEqual({ '720p': 619, '1080p': 796 });
    expect(flux.credits).toBe(796);
    expect(ltx.unit).toBe('second');
    expect(ltx.credits).toBe(160);
    expect(ltx.creditsByVariant).toBeUndefined();
    expect(grok.unit).toBe('second');
    expect(grok.credits).toBe(107);
    expect(grok.creditsByVariant).toBeUndefined();

    const tools = await fetchVideoToolModels(['video.extend']);
    expect(tools.get('video.extend')).toEqual({
      slug: 'grok-extend-video',
      name: 'Grok Imagine Extend',
      credits: 107,
      unit: 'second',
    });
  });
});
