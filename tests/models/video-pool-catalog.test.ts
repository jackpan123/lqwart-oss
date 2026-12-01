/**
 * 主池(animate-video / create-video)投影的 pro 影子解析(0054 wan-3.0
 * Prime),两个半边与 motion-catalog.test.ts 同构:
 *
 * ① 纯函数 projectVideoCatalog:影子条**不进列表**只挂在主条 `pro` 键上、
 *    影子闸不过时主条仍上而 pro 键缺省(Mode 卡回落 Standard,而不是摆
 *    一档提交必 400 的 Prime);
 * ② PGlite 真迁移链:两池逐条同序;0138(LQW-302)下架后阿里系与其影子条
 *    都不进池 —— 「前端显示的 = 内核会受理的」防漂移闸,改价/下架忘了对齐
 *    会当场红。
 */
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  projectVideoCatalog,
  projectVideoToolModel,
} from '@/shared/models/video-catalog';

import { createKernelTestDb, type KernelTestDb } from '../kernel/helpers';

let testDb: KernelTestDb;
vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));

// 0054 的 effective_at 是 2026-08-25T00:00:00Z —— NOW 必须晚于它。
const NOW = new Date('2026-08-26T00:00:00Z');
const PAST = new Date('2026-08-25T00:00:00Z');

type Row = {
  id: string;
  displayName: string;
  capabilities: string | null;
  status: string;
};

const model = (id: string, over: Partial<Row> = {}): Row => ({
  id,
  displayName: id,
  capabilities: '{"t2v":true,"i2v":true,"audio":true}',
  status: 'live',
  ...over,
});
const price = (canonicalModelId: string, credits: number) => ({
  canonicalModelId,
  credits,
  unit: 'second',
  effectiveAt: PAST,
});
const route = (canonicalModelId: string, lane: 't2v' | 'i2v' | 'ref2v') => ({
  canonicalModelId,
  constraints: `["${lane}"]`,
  priority: 50,
});

const MODELS = [
  model('wan-3.0', { displayName: 'Wan 3.0' }),
  model('wan-3.0-prime'),
];
const PRICES = [price('wan-3.0', 89), price('wan-3.0-prime', 107)];
const ROUTES = MODELS.flatMap((m) => [route(m.id, 't2v'), route(m.id, 'i2v')]);

describe('projectVideoCatalog 的 pro 影子解析(纯函数)', () => {
  it('advertises reference images only with a live unique reference route, including Fast mode', () => {
    const ids = ['seedance-2.0', 'seedance-2.0-fast'];
    const ms = ids.map((id) =>
      model(id, { capabilities: '{"t2v":true,"ref2v":true}' })
    );
    const ps = ids.map((id) => price(id, 460));
    const rs = ids.flatMap((id) => [route(id, 't2v'), route(id, 'ref2v')]);
    const catalog = projectVideoCatalog(ms, ps, rs, NOW, 'video.t2v');
    expect(catalog[0].referenceVideo?.maxImages).toBe(9);
    expect(catalog[0].pro?.referenceVideo?.maxImages).toBe(9);
    const withoutRoute = projectVideoCatalog(
      ms,
      ps,
      rs.filter((r) => r.constraints !== '["ref2v"]'),
      NOW,
      'video.t2v'
    );
    expect(withoutRoute[0].referenceVideo).toBeUndefined();
    expect(
      projectVideoCatalog(
        ms,
        ps,
        [...rs, route(ids[0], 'ref2v')],
        NOW,
        'video.t2v'
      )[0].referenceVideo
    ).toBeUndefined();
  });

  it('keeps the dedicated Wan reference-video page independent of Seedance pool routes', () => {
    const ids = ['seedance-2.0', 'seedance-2.0-fast', 'wan-ref2v'];
    const ms = ids.map((id) => model(id, { capabilities: '{"ref2v":true}' }));
    const ps = ids.map((id) => price(id, 460));
    const rs = ids.map((id) => route(id, 'ref2v'));
    expect(projectVideoToolModel('video.ref2v', ms, ps, rs, NOW)?.slug).toBe(
      'wan-ref2v'
    );
    expect(
      projectVideoToolModel('video.ref2v', ms.slice(0, 2), ps, rs, NOW)
    ).toBeNull();
  });
  it('影子条不进列表,只挂在主条 pro 键上(t2v / i2v 两池同款)', () => {
    for (const capability of ['video.t2v', 'video.i2v'] as const) {
      const out = projectVideoCatalog(MODELS, PRICES, ROUTES, NOW, capability);
      expect(out.map((m) => m.slug)).toEqual(['wan-3.0']);
      expect(out[0].pro).toEqual({
        slug: 'wan-3.0-prime',
        credits: 107,
        unit: 'second',
        // 没有分档行 → 空表(有分档行时键 = 小写档名,见下面真迁移链的 kling-3-omni)。
        creditsByVariant: {},
      });
    }
  });

  it('影子条闸不过(下架/缺价)时主条仍上而 pro 键缺省', () => {
    const demoted = MODELS.map((m) =>
      m.id === 'wan-3.0-prime' ? { ...m, status: 'deprecated' } : m
    );
    expect(
      projectVideoCatalog(demoted, PRICES, ROUTES, NOW, 'video.t2v')[0].pro
    ).toBeUndefined();
    const noPrice = PRICES.filter(
      (p) => p.canonicalModelId !== 'wan-3.0-prime'
    );
    expect(
      projectVideoCatalog(MODELS, noPrice, ROUTES, NOW, 'video.t2v')[0].pro
    ).toBeUndefined();
  });
});

describe('PGlite 真迁移链(0054 seed → 主池)', () => {
  beforeEach(async () => {
    ({ db: testDb } = await createKernelTestDb());
  });

  /*
   * 的 image2videoModelConfigs 共 33 款 + 免登录 SSR 逐段核;09-08「弹框 13 款」
   * 是虚拟列表数少了)。LQW-109 按此重新上架 18 款,我们 31 款同序,缺
   * HappyHorse(1.0)/ Veo 3.1(要改价 / 迁移 → LQW-133 / LQW-74)。18 款进池
   * 即证明它们过了四道闸(live、能力位、现行价、唯一路由)。
   * 的 text2videoModelConfigs 共 34 款 + SSR 逐段核)。LQW-78 重新上架 16 款,
   * 我们 29 款同序,缺 HappyHorse(1.0)/ Veo 3.1 / Wan 2.6 / Kling O1 /
   * Kling 2.1(LQW-133 / LQW-74 / 迁移决策)。LTX 2.5 Audio-to-Video 只在
   */
  it('两池与设计稿清单逐条同序:i2v 25 款、t2v 25 款(0138 下架阿里系后;LQW-109 / LQW-78 重新上架批 + LQW-74 Veo 3.1),LTX 2.5 A2V 只进 t2v 池(0085)', async () => {
    const schema = await import('@/config/db/schema.postgres');
    const models = await testDb
      .select({
        id: schema.canonicalModel.id,
        displayName: schema.canonicalModel.displayName,
        capabilities: schema.canonicalModel.capabilities,
        status: schema.canonicalModel.status,
      })
      .from(schema.canonicalModel);
    const prices = await testDb
      .select({
        canonicalModelId: schema.modelPrice.canonicalModelId,
        credits: schema.modelPrice.credits,
        unit: schema.modelPrice.unit,
        variant: schema.modelPrice.variant,
        effectiveAt: schema.modelPrice.effectiveAt,
      })
      .from(schema.modelPrice);
    const routes = await testDb
      .select({
        canonicalModelId: schema.modelProviderRoute.canonicalModelId,
        constraints: schema.modelProviderRoute.constraints,
        priority: schema.modelProviderRoute.priority,
      })
      .from(schema.modelProviderRoute);
    // 挪到 0098 分档价生效之后(Omni / H3 Max / A2V 的价行都不在 0098)。
    const now = new Date('2026-09-24T00:00:00Z');

    const REFERENCE_I2V = [
      'seedance-2.5',
      'seedance-2.0',
      'minimax-h3-max',
      'minimax-h3-max-turbo',
      'gemini-omni-flash-1.1',
      'minimax-h3',
      'gemini-omni-flash',
      'flux-3-video',
      'ltx-2.5',
      'seedance-2.0-mini',
      'kling-3-omni-video',
      'grok-imagine-1.5',
      'pixverse-c1',
      'pixverse-v6',
      'seedance-1.5-pro',
      'grok-imagine-video',
      'kling-3.0',
      'kling-2.6',
      'kling-2.5',
      'kling-o1-flf',
      'hailuo-02',
      'hailuo-2.3',
      'kling-2.1',
      'seedance-1.0',
      'pixverse-5',
    ];
    expect(
      projectVideoCatalog(models, prices, routes, now, 'video.i2v').map(
        (m) => m.slug
      )
    ).toEqual(REFERENCE_I2V);

    // 0082 的六行分档价必须随模型进前端(#474 上线当晚生产实测漏挂:价签退到 619 上界)。
    const omni = projectVideoCatalog(
      models,
      prices,
      routes,
      now,
      'video.i2v'
    ).find((m) => m.slug === 'kling-3-omni-video');
    expect(omni?.credits).toBe(619);
    expect(omni?.creditsByVariant).toEqual({
      '720p': 124,
      '720p+audio': 177,
      '1080p': 177,
      '1080p+audio': 248,
      '4k': 619,
      '4k+audio': 619,
    });

    const h3max = projectVideoCatalog(models, prices, routes, now, 'video.i2v');
    expect(
      h3max.find((m) => m.slug === 'minimax-h3-max')?.creditsByVariant
    ).toEqual({ '480p': 89, '768p': 124 });
    // LQW-300 correction: the new 768P tier is 114 credits (75% floor at
    // $0.08/s upstream), while old 89-credit rows remain append-only history.
    const h3Now = projectVideoCatalog(
      models,
      prices,
      routes,
      new Date('2026-10-21T12:00:00Z'),
      'video.i2v'
    ).find((m) => m.slug === 'minimax-h3');
    expect(h3Now?.creditsByVariant).toMatchObject({
      '768p': 114,
      '2k': 195,
    });
    expect(
      h3max.find((m) => m.slug === 'minimax-h3-max-turbo')?.creditsByVariant
    ).toEqual({ '480p': 54, '768p': 71 });

    // LQW-109:重新上架的 18 款价格随模型进前端(0052 / 0098 现行价)。
    const i2v = h3max;
    expect(
      i2v.find((m) => m.slug === 'hailuo-02')?.creditsByVariant
    ).toEqual({ '768p': 71, '512p': 71 });
    expect(
      i2v.find((m) => m.slug === 'pixverse-c1')?.creditsByVariant
    ).toMatchObject({ '720p+audio': 107 });
    expect(i2v.find((m) => m.slug === 'kling-3.0')).toMatchObject({
      credits: 195,
      unit: 'second',
    });

    const REFERENCE_T2V = [
      'seedance-2.5',
      'seedance-2.0',
      'minimax-h3-max',
      'minimax-h3-max-turbo',
      'gemini-omni-flash-1.1',
      'minimax-h3',
      'gemini-omni-flash',
      'flux-3-video',
      'ltx-2.5',
      'ltx-2.5-a2v',
      'seedance-2.0-mini',
      'kling-3-omni-video',
      'pixverse-c1',
      'pixverse-v6',
      // LQW-74(0103):Veo 3.1 回到 t2v 池,Kling 3.0 之前(Wan 2.7 已于 0138 下架)。
      'veo-3.1',
      'kling-3.0',
      'seedance-1.5-pro',
      'grok-imagine-1.5',
      'grok-imagine-video',
      'kling-2.6',
      'kling-2.5',
      'hailuo-02',
      'hailuo-2.3',
      'seedance-1.0',
      'pixverse-5',
    ];
    const t2v = projectVideoCatalog(models, prices, routes, now, 'video.t2v');
    expect(t2v.map((m) => m.slug)).toEqual(REFERENCE_T2V);

    // LQW-78:重新上架的 16 款价格随模型进 t2v 前端(0052 / 0098 现行价)。
    expect(
      t2v.find((m) => m.slug === 'hailuo-02')?.creditsByVariant
    ).toEqual({ '768p': 71, '512p': 71 });
    expect(
      t2v.find((m) => m.slug === 'seedance-1.5-pro')?.creditsByVariant
    ).toMatchObject({ '480p': 18 });
    expect(t2v.find((m) => m.slug === 'kling-3.0')).toMatchObject({
      credits: 195,
      unit: 'second',
    });

    // 0085:音频形按 video.a2v 过闸,fast 主条 195/s + pro 影子 266/s(与 ltx-2.5 同成本同价)。
    const a2v = t2v.find((m) => m.slug === 'ltx-2.5-a2v');
    expect(a2v?.credits).toBe(195);
    expect(a2v?.unit).toBe('second');
    expect(a2v?.pro).toMatchObject({ slug: 'ltx-2.5-a2v-pro', credits: 266, unit: 'second' });
    expect(a2v?.audioInput).toBe(true);
  });

  it('0103 Veo 3.1 三档:Lite / Fast 影子档过闸挂在 tiers 上,价逐值对上;影子不单独成条,i2v 池不多条', async () => {
    const schema = await import('@/config/db/schema.postgres');
    const models = await testDb
      .select({
        id: schema.canonicalModel.id,
        displayName: schema.canonicalModel.displayName,
        capabilities: schema.canonicalModel.capabilities,
        status: schema.canonicalModel.status,
      })
      .from(schema.canonicalModel);
    const prices = await testDb
      .select({
        canonicalModelId: schema.modelPrice.canonicalModelId,
        credits: schema.modelPrice.credits,
        unit: schema.modelPrice.unit,
        variant: schema.modelPrice.variant,
        effectiveAt: schema.modelPrice.effectiveAt,
      })
      .from(schema.modelPrice);
    const routes = await testDb
      .select({
        canonicalModelId: schema.modelProviderRoute.canonicalModelId,
        constraints: schema.modelProviderRoute.constraints,
        priority: schema.modelProviderRoute.priority,
      })
      .from(schema.modelProviderRoute)
      .where(eq(schema.modelProviderRoute.enabled, true));
    const now = new Date('2026-09-30T00:00:00Z');

    const t2v = projectVideoCatalog(models, prices, routes, now, 'video.t2v');
    const veo = t2v.find((m) => m.slug === 'veo-3.1');
    expect(veo).toBeDefined();
    // Quality = 主条本身(0098 六行)。
    expect(veo?.creditsByVariant).toEqual({
      '720p': 301,
      '720p+audio': 602,
      '1080p': 301,
      '1080p+audio': 602,
      '4k': 602,
      '4k+audio': 884,
    });
    expect(veo?.referenceVideo).toMatchObject({ maxImages: 3, durations: [8] });
    expect(veo?.tiers?.map((t) => [t.value, t.slug])).toEqual([
      ['lite', 'veo-3.1-lite'],
      ['fast', 'veo-3.1-fast'],
    ]);
    const lite = veo?.tiers?.[0];
    expect(lite).toMatchObject({ unit: 'second', resolutions: ['720p', '1080p'] });
    expect(lite?.creditsByVariant).toEqual({
      '720p': 54,
      '720p+audio': 89,
      '1080p': 89,
      '1080p+audio': 124,
    });
    // Lite 没有参考图端点。
    expect(lite?.referenceVideo).toBeUndefined();
    const fast = veo?.tiers?.[1];
    expect(fast?.creditsByVariant).toEqual({
      '720p': 160,
      '720p+audio': 230,
      '1080p': 160,
      '1080p+audio': 230,
      '4k': 442,
      '4k+audio': 531,
    });
    // Fast + 参考图先不放 4K(owner 决策清单 LQW-185)。
    expect(fast?.referenceVideo).toMatchObject({
      maxImages: 3,
      resolutions: ['720p', '1080p'],
      durations: [8],
    });
    expect(t2v.some((m) => m.slug === 'veo-3.1-lite')).toBe(false);
    expect(t2v.some((m) => m.slug === 'veo-3.1-fast')).toBe(false);

    // Frame to Video 面仍不上 Veo 3.1(另票),影子档也不进 i2v 池。
    const i2v = projectVideoCatalog(models, prices, routes, now, 'video.i2v');
    expect(
      i2v.filter((m) => m.slug.startsWith('veo')).map((m) => m.slug)
    ).toEqual([]);
  });

  it('0138 下架后阿里系(万相 / HappyHorse)不进 t2v / i2v 主池,影子条也不单独成条', async () => {
    const schema = await import('@/config/db/schema.postgres');
    const models = await testDb
      .select({
        id: schema.canonicalModel.id,
        displayName: schema.canonicalModel.displayName,
        capabilities: schema.canonicalModel.capabilities,
        status: schema.canonicalModel.status,
      })
      .from(schema.canonicalModel);
    const prices = await testDb
      .select({
        canonicalModelId: schema.modelPrice.canonicalModelId,
        credits: schema.modelPrice.credits,
        unit: schema.modelPrice.unit,
        effectiveAt: schema.modelPrice.effectiveAt,
      })
      .from(schema.modelPrice);
    const routes = await testDb
      .select({
        canonicalModelId: schema.modelProviderRoute.canonicalModelId,
        constraints: schema.modelProviderRoute.constraints,
        priority: schema.modelProviderRoute.priority,
      })
      .from(schema.modelProviderRoute);

    for (const capability of ['video.t2v', 'video.i2v'] as const) {
      const out = projectVideoCatalog(models, prices, routes, NOW, capability);
      expect(
        out
          .map((m) => m.slug)
          .filter((slug) => /^(wan-|happyhorse)/.test(slug)),
        capability
      ).toEqual([]);
    }
    const current = projectVideoCatalog(
      models,
      prices,
      routes,
      new Date('2026-09-08T00:00:00Z'),
      'video.t2v'
    );
    expect(
      current.find((m) => m.slug === 'seedance-2.0')?.referenceVideo?.maxImages
    ).toBe(9);
    expect(
      current.find((m) => m.slug === 'seedance-2.0')?.pro?.referenceVideo
        ?.maxImages
    ).toBe(9);
  });
});
