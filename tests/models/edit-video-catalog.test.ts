/**
 * Edit Video 模型池投影:
 *
 * ① 纯函数 projectEditVideoCatalog:小池也铺 creditsByVariant(此前小池按
 *    effectiveAt 取「最新一行」,分档行落库后会取到最后插入的那一档,与内核
 *    pickVariantPrice 不同源);没给档的回落价 = 分档里最贵的一行(fail-closed);
 * ② PGlite 真迁移链:0032 → 0052 → 0090 跑完后,真表投影出的池正好 1 条 Kling O1,
 *    unit=second、720p 195 / 1080p 248、回落 248 —— 「前端显示的 = 内核会受理的」防漂移闸。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { projectEditVideoCatalog } from '@/shared/models/video-catalog';

import { createKernelTestDb, type KernelTestDb } from '../kernel/helpers';

let testDb: KernelTestDb;
vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));

// 晚于 0101 价行的 effective_at(2026-09-29 零点)
const NOW = new Date('2026-09-30T12:00:00Z');
const PAST = new Date('2026-09-09T00:00:00Z');
const OLDER = new Date('2026-08-20T00:00:00Z');

const MODELS = [
  {
    id: 'kling-o1-edit',
    displayName: 'Kling O1',
    capabilities: '{"edit":true}',
    status: 'live',
  },
];
const ROUTES = [
  { canonicalModelId: 'kling-o1-edit', constraints: '["edit"]', priority: 55 },
];

describe('projectEditVideoCatalog(纯函数)', () => {
  it('分档行铺进 creditsByVariant,回落价 = 最贵那档(不是最后插入的那行)', () => {
    const prices = [
      // 旧的一口价行(0052)留着,分档行之后它不再被选中。
      {
        canonicalModelId: 'kling-o1-edit',
        credits: 743,
        unit: 'job',
        effectiveAt: OLDER,
      },
      {
        canonicalModelId: 'kling-o1-edit',
        credits: 248,
        unit: 'second',
        variant: '1080p',
        effectiveAt: PAST,
      },
      // 720p 行故意放在最后:按「最新一行」取会拿到 195。
      {
        canonicalModelId: 'kling-o1-edit',
        credits: 195,
        unit: 'second',
        variant: '720p',
        effectiveAt: PAST,
      },
    ];
    const [model] = projectEditVideoCatalog(MODELS, prices, ROUTES, NOW);
    expect(model.slug).toBe('kling-o1-edit');
    expect(model.routeSlug).toBe('kling-O1');
    expect(model.unit).toBe('second');
    expect(model.credits).toBe(248);
    expect(model.creditsByVariant).toEqual({ '720p': 195, '1080p': 248 });
    expect(model.resolutions).toEqual(['1080p', '720p']);
  });

  it('装饰表外的 edit 模型不进池;缺价 / 下架 / 无路由不进池', () => {
    const prices = [
      {
        canonicalModelId: 'kling-o1-edit',
        credits: 248,
        unit: 'second',
        variant: '1080p',
        effectiveAt: PAST,
      },
    ];
    expect(
      projectEditVideoCatalog(
        [...MODELS, { ...MODELS[0], id: 'mystery-edit' }],
        [...prices, { ...prices[0], canonicalModelId: 'mystery-edit' }],
        [...ROUTES, { ...ROUTES[0], canonicalModelId: 'mystery-edit' }],
        NOW
      ).map((m) => m.slug)
    ).toEqual(['kling-o1-edit']);
    expect(projectEditVideoCatalog(MODELS, [], ROUTES, NOW)).toEqual([]);
    expect(
      projectEditVideoCatalog(
        [{ ...MODELS[0], status: 'retired' }],
        prices,
        ROUTES,
        NOW
      )
    ).toEqual([]);
    expect(projectEditVideoCatalog(MODELS, prices, [], NOW)).toEqual([]);
  });
});

describe('PGlite 真迁移链(0032 / 0052 / 0090 / 0091 / 0092 seed → 池)', () => {
  beforeEach(async () => {
    ({ db: testDb } = await createKernelTestDb());
  });

  it('迁移跑完后投影七条按设计稿位次,各自按秒分档价与 seed 逐值对上', async () => {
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

    const out = projectEditVideoCatalog(models, prices, routes, NOW);
    /*
     * Grok 9);Wan 2.7 / HappyHorse 两条 0138 下架(LQW-302)。价按秒、只登记面上露的档
     * (没露的档一旦有行,没 Output 卡的面会被 fail-closed 按最贵档收)。
     */
    expect(
      out.map((m) => ({
        slug: m.slug,
        name: m.name,
        credits: m.credits,
        unit: m.unit,
        creditsByVariant: m.creditsByVariant,
        routeSlug: m.routeSlug,
      }))
    ).toEqual([
      {
        slug: 'gemini-omni-flash-edit',
        name: 'Gemini Omni Flash',
        credits: 160,
        unit: 'second',
        creditsByVariant: { '720p': 160 },
        routeSlug: 'gemini-omni-flash',
      },
      {
        slug: 'kling-o1-edit',
        name: 'Kling O1',
        credits: 248,
        unit: 'second',
        creditsByVariant: { '720p': 195, '1080p': 248 },
        routeSlug: 'kling-O1',
      },
      {
        slug: 'kling-3-omni-edit',
        name: 'Kling 3.0 Omni',
        credits: 248,
        unit: 'second',
        creditsByVariant: { '720p': 195, '1080p': 248 },
        routeSlug: 'kling-3-omni',
      },
      {
        slug: 'grok-imagine-edit',
        name: 'Grok Imagine',
        credits: 89,
        unit: 'second',
        creditsByVariant: { '480p': 89 },
        routeSlug: 'grok-imagine',
      },
      {
        slug: 'ltx-2.3-retake',
        name: 'LTX 2.3',
        credits: 160,
        unit: 'second',
        creditsByVariant: undefined,
        routeSlug: 'ltx2-3',
      },
    ]);
  });
});

describe('fetchEditVideoCatalog(真查询 → 池;2026-09-10 生产事故回归)', () => {
  beforeEach(async () => {
    ({ db: testDb } = await createKernelTestDb());
  });

  it('loadToolRows 取到 variant 列:池里带 creditsByVariant,回落价是最贵档而不是平手行', async () => {
    const { fetchEditVideoCatalog } = await import(
      '@/shared/models/video-catalog'
    );
    const pool = await fetchEditVideoCatalog();
    const model = pool.find((m) => m.slug === 'kling-o1-edit')!;
    expect(model).toBeDefined();
    // #537 上线当天生产实读:credits 195、没有 creditsByVariant —— 面上按 720p 报价,
    // 内核按 1080p 收。这两行就是那个洞的形状。
    expect(model.creditsByVariant).toEqual({ '720p': 195, '1080p': 248 });
    expect(model.credits).toBe(248);
  });
});
