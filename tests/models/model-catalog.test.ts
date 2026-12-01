/**
 * 模型目录投影(model-catalog)的两个半边:
 *
 * ① 纯函数 projectImageCatalog:归池/滤除/现行价/装饰合成的口径断言;
 * ② PGlite 真迁移链:整仓 migrations_postgres 跑完后投影出的目录必须
 *    + 5 编辑,credits 逐值对上迁移链里的价行(0003/0010/0011/0012 起,
 *    0049 毛利地板、0052 面额、0068 grok-imagine-image-2 依次叠加),
 *    stub 验证桩绝不上架。
 *    这条测试就是「前端显示的 = 内核会受理的」防漂移闸:以后改 seed /
 *    上下架模型,忘了对齐会当场红。
 */
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  canonicalModel,
  modelPrice,
  modelProviderRoute,
} from '@/config/db/schema';
import {
  fetchImageModelCatalog,
  projectImageCatalog,
  type CatalogModelRow,
} from '@/shared/models/model-catalog';

import { createKernelTestDb, type KernelTestDb } from '../kernel/helpers';

let testDb: KernelTestDb;
vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));

/**
 * 只给下面那组**手写 fixture** 的纯函数用例用:它们的价行都是本文件现写的
 * (2026-01-01 / 2026-06-01 / 2027-01-01),与真迁移链无关,钉死无妨。
 * 真迁移链那组用例不许用它 —— 见「registry 投影」里的 allPricesActiveAt。
 */
const NOW = new Date('2026-08-12T00:00:00Z');

const row = (over: Partial<CatalogModelRow>): CatalogModelRow => ({
  id: 'm',
  family: 'gemini-image',
  displayName: 'M',
  mediaType: 'image',
  status: 'live',
  capabilities: '{"t2i":true,"i2i":true}',
  ...over,
});
const price = (
  canonicalModelId: string,
  credits: number,
  at = '2026-01-01',
  variant: string | null = null
) => ({
  canonicalModelId,
  credits,
  effectiveAt: new Date(at),
  variant,
});

// 展示白名单全部有 DB 行:presentation 表序全量投影(hidden/无启用路由的行
// 这份表序 = model-decor.ts 的 CREATE_MODEL_PRESENTATION 逐行同序,改装饰表
// 就得改这里(model-presentation.test.ts 钉的是同一份数据的文案面)。
/** 0138(LQW-302)下架的阿里系生图 / 编辑条:装饰表留着,三个池都不再投影。 */
const DELISTED_ALIBABA_IMAGE_IDS: readonly string[] = [
  'wan-2.7-image',
  'wan-2.7-image-pro',
  'wan-2.7-image-pro-edit',
  'qwen-image',
  'qwen-image-2',
  'qwen-image-3',
  'qwen-image-max',
  'qwen-image-edit-2511',
  'z-image-turbo',
];

const EXPECTED_PARITY_32_IDS = [
  'gpt-image-2',
  'gemini-3.1-flash-lite-image',
  'gemini-3.1-flash-image',
  'seedream-5.0-pro',
  'gemini-3-pro-image',
  'recraft-v4',
  'wan-2.7-image',
  'grok-imagine-image-2',
  'grok-imagine',
  'seedream-5.0-lite',
  'seedream-4.5',
  'kling-3-omni',
  'gemini-2.5-flash-image',
  'seedream-4.0',
  'qwen-image-3',
  'qwen-image-2',
  'kling-o1',
  'flux-kontext-pro',
  'gpt-image-1.5',
  'flux-2-pro',
  'z-image-turbo',
  'qwen-image-max',
  'qwen-image',
  'flux-2-klein-9b',
  'flux-2-max',
  'flux-2-flex',
  'flux-1-dev',
  'flux-1.1-pro',
  'flux-kontext-max',
  'juggernaut-flux-pro',
  'juggernaut-xl',
  'dynavision-xl',
] as const;

describe('projectImageCatalog(纯函数口径)', () => {
  it('四道闸与 resolveModel 同款:非 live / 无价 / 无路由 / validation_only 全滤', () => {
    const { createModels } = projectImageCatalog(
      [
        row({ id: 'ok' }),
        row({ id: 'hidden', status: 'hidden' }),
        row({ id: 'no-price' }),
        row({ id: 'no-route' }),
        row({
          id: 'stub-pixel',
          capabilities: '{"t2i":true,"validation_only":true}',
        }),
      ],
      [price('ok', 2), price('no-route', 2), price('stub-pixel', 1)],
      [
        { canonicalModelId: 'ok', constraints: null, priority: 50 },
        { canonicalModelId: 'no-price', constraints: null, priority: 50 },
        { canonicalModelId: 'stub-pixel', constraints: null, priority: 50 },
      ],
      NOW
    );
    expect(createModels.map((model) => model.slug)).toEqual(['ok']);
  });

  it('归池:t2i 进生图池,i2i-only 进编辑池', () => {
    const { createModels, editModels } = projectImageCatalog(
      [
        row({ id: 'gen' }),
        row({ id: 'edit-only', capabilities: '{"i2i":true}' }),
      ],
      [price('gen', 2), price('edit-only', 5)],
      [
        { canonicalModelId: 'gen', constraints: null, priority: 50 },
        { canonicalModelId: 'edit-only', constraints: null, priority: 50 },
      ],
      NOW
    );
    expect(createModels.map((model) => model.slug)).toEqual(['gen']);
    expect(editModels.map((model) => model.slug)).toEqual(['edit-only']);
  });

  it('exposes a model when its capability has a unique top-priority route (kernel 同口径)', () => {
    const catalog = projectImageCatalog(
      [
        row({ id: 'one' }),
        row({ id: 'shadowed' }),
        row({ id: 'tied' }),
        row({ id: 'wrong-lane' }),
      ],
      [
        price('one', 2),
        price('shadowed', 2),
        price('tied', 2),
        price('wrong-lane', 2),
      ],
      [
        { canonicalModelId: 'one', constraints: '["t2i"]', priority: 50 },
        { canonicalModelId: 'one', constraints: '["i2i"]', priority: 55 },
        // 主路由 + 更低优先级休眠逃生行:取首,照常上架(视频三模型形态)。
        { canonicalModelId: 'shadowed', constraints: '["t2i"]', priority: 50 },
        { canonicalModelId: 'shadowed', constraints: null, priority: 100 },
        // 同 priority 并列 = 真歧义:内核会拒,前端不摆。
        { canonicalModelId: 'tied', constraints: '["t2i"]', priority: 50 },
        { canonicalModelId: 'tied', constraints: null, priority: 50 },
        {
          canonicalModelId: 'wrong-lane',
          constraints: '["i2i"]',
          priority: 50,
        },
      ],
      NOW
    );

    expect(catalog.createModels.map((model) => model.slug)).toEqual([
      'one',
      'shadowed',
    ]);
  });

  it('现行价 = effective_at<=now 最新一行;未来价不生效', () => {
    const { createModels } = projectImageCatalog(
      [row({ id: 'm1' })],
      [
        price('m1', 1, '2026-01-01'),
        price('m1', 7, '2026-06-01'), // 现行
        price('m1', 99, '2027-01-01'), // 未来价,不生效
      ],
      [{ canonicalModelId: 'm1', constraints: null, priority: 50 }],
      NOW
    );
    expect(createModels[0].credits).toBe(7);
  });

  it('分档价行铺进 creditsByVariant,credits = 最贵档(与内核 fail-closed 同口径,LQW-220)', () => {
    const { createModels } = projectImageCatalog(
      [row({ id: 'm1' }), row({ id: 'm2' })],
      [
        price('m1', 89, '2026-01-01'), // 不分档旧行:有分档行时不再作数
        price('m1', 89, '2026-06-01', '~low'),
        price('m1', 89, '2026-06-01', '~Medium'),
        price('m1', 319, '2026-06-01', '~high'),
        price('m1', 999, '2027-01-01', '~high'), // 未来价,不生效
        price('m2', 7, '2026-06-01'),
      ],
      [
        { canonicalModelId: 'm1', constraints: null, priority: 50 },
        { canonicalModelId: 'm2', constraints: null, priority: 50 },
      ],
      NOW
    );
    const m1 = createModels.find((model) => model.slug === 'm1')!;
    expect(m1.credits).toBe(319);
    expect(m1.creditsByVariant).toEqual({
      '~low': 89,
      '~medium': 89,
      '~high': 319,
    });
    const m2 = createModels.find((model) => model.slug === 'm2')!;
    expect(m2.credits).toBe(7);
    expect('creditsByVariant' in m2).toBe(false);
  });

  it('装饰合成:有装饰用装饰,缺装饰给兜底卡(name=DB displayName,routeSlug 去点)', () => {
    const { createModels } = projectImageCatalog(
      [
        row({
          id: 'gpt-image-2',
          family: 'gpt-image',
          displayName: 'GPT Image 2',
        }),
        row({
          id: 'brand.new-model',
          family: 'unknown-fam',
          displayName: 'Brand New',
        }),
      ],
      [price('gpt-image-2', 4), price('brand.new-model', 2)],
      [
        { canonicalModelId: 'gpt-image-2', constraints: null, priority: 50 },
        {
          canonicalModelId: 'brand.new-model',
          constraints: null,
          priority: 50,
        },
      ],
      NOW
    );
    const gpt = createModels.find((model) => model.slug === 'gpt-image-2')!;
    expect(gpt.routeSlug).toBe('gpt-image-2');
    expect(gpt.extras).toEqual({ quality: true, outputFormat: true });
    expect(gpt.provider).toBe('openai');

    const fresh = createModels.find(
      (model) => model.slug === 'brand.new-model'
    )!;
    expect(fresh.name).toBe('Brand New');
    expect(fresh.routeSlug).toBe('brand-new-model'); // 点号替换,URL 段不含点
    expect(fresh.provider).toBe('house'); // 未知 family 兜底
    expect(fresh.ratios.length).toBeGreaterThan(0);
    // 有装饰的排前,兜底卡殿后
    expect(createModels[0].slug).toBe('gpt-image-2');
  });

  it('DB capabilities.ref_images_max 优先于装饰表', () => {
    const { createModels } = projectImageCatalog(
      [
        row({
          id: 'seedream-4.5',
          family: 'seedream',
          capabilities: '{"t2i":true,"i2i":true,"ref_images_max":14}',
        }),
      ],
      [price('seedream-4.5', 3)],
      [{ canonicalModelId: 'seedream-4.5', constraints: null, priority: 50 }],
      NOW
    );
    expect(createModels[0].refImagesMax).toBe(14);
  });

  it('legacy rollout gate excludes parity-only registry additions', () => {
    const parityOnlyIds = [
      'seedream-5.0-pro',
      'gpt-image-1.5',
      'qwen-image-max',
      'qwen-image',
      'flux-2-klein-9b',
      'juggernaut-xl',
      'dynavision-xl',
      'wai-ani-ponyxl',
      // LQW-56 影子档(0100)
      'recraft-v4-vector',
      'recraft-v4-pro',
      'recraft-v4-pro-vector',
      'wan-2.7-image-pro',
    ];
    const models = [
      row({ id: 'gpt-image-2', displayName: 'GPT Image 2' }),
      ...parityOnlyIds.map((id) => row({ id, displayName: id })),
    ];
    const prices = models.map((model) => price(model.id, 2));
    const routes = models.map((model) => ({
      canonicalModelId: model.id,
      constraints: null,
      priority: 50,
    }));

    expect(
      projectImageCatalog(
        models,
        prices,
        routes,
        NOW,
        'legacy'
      ).createModels.map((model) => model.slug)
    ).toEqual(['gpt-image-2']);
  });
});

describe('Mode / Format 影子条投影(LQW-56)', () => {
  const recraftRows = [
    row({ id: 'recraft-v4', family: 'recraft', capabilities: '{"t2i":true}' }),
    row({ id: 'recraft-v4-vector', family: 'recraft', capabilities: '{"t2i":true}' }),
    row({ id: 'recraft-v4-pro', family: 'recraft', capabilities: '{"t2i":true}' }),
    row({
      id: 'recraft-v4-pro-vector',
      family: 'recraft',
      capabilities: '{"t2i":true}',
    }),
  ];
  const routesFor = (ids: string[]) =>
    ids.map((id) => ({
      canonicalModelId: id,
      constraints: '["t2i"]',
      priority: 50,
    }));

  it('影子过与父条相同的闸:下架 / 无价 / 无路由的影子不挂,父条照常', () => {
    const { createModels } = projectImageCatalog(
      [
        ...recraftRows.slice(0, 2),
        { ...recraftRows[2], status: 'hidden' },
        recraftRows[3],
      ],
      [
        price('recraft-v4', 71),
        price('recraft-v4-vector', 124),
        price('recraft-v4-pro', 372),
        // pro-vector 无价
      ],
      routesFor(['recraft-v4', 'recraft-v4-vector', 'recraft-v4-pro', 'recraft-v4-pro-vector']),
      NOW,
      'catalog-v2'
    );
    const recraft = createModels.find((model) => model.slug === 'recraft-v4')!;
    expect(recraft.credits).toBe(71);
    expect(recraft.shadows).toEqual([{ slug: 'recraft-v4-vector', credits: 124 }]);
    // 影子自己不单列成行。
    expect(createModels.map((model) => model.slug)).toEqual(['recraft-v4']);
  });

  it('一条影子都没过闸时父条不带 shadows 键', () => {
    const { createModels } = projectImageCatalog(
      recraftRows,
      [price('recraft-v4', 71)],
      routesFor(['recraft-v4']),
      NOW,
      'catalog-v2'
    );
    expect(createModels[0].slug).toBe('recraft-v4');
    expect(createModels[0]).not.toHaveProperty('shadows');
  });

  it('父条吃参考图时,影子的 i2i 也必须唯一可路由', () => {
    const wanRows = [
      row({
        id: 'wan-2.7-image',
        family: 'wan-image',
        capabilities: '{"t2i":true,"i2i":true}',
      }),
      row({
        id: 'wan-2.7-image-pro',
        family: 'wan-image',
        capabilities: '{"t2i":true,"i2i":true}',
      }),
    ];
    const prices = [price('wan-2.7-image', 89), price('wan-2.7-image-pro', 124)];
    const both = (id: string) => [
      { canonicalModelId: id, constraints: '["t2i"]', priority: 50 },
      { canonicalModelId: id, constraints: '["i2i"]', priority: 55 },
    ];
    const withI2i = projectImageCatalog(
      wanRows,
      prices,
      [...both('wan-2.7-image'), ...both('wan-2.7-image-pro')],
      NOW,
      'catalog-v2'
    );
    expect(withI2i.createModels[0].shadows).toEqual([
      { slug: 'wan-2.7-image-pro', credits: 124 },
    ]);

    const t2iOnly = projectImageCatalog(
      wanRows,
      prices,
      [
        ...both('wan-2.7-image'),
        { canonicalModelId: 'wan-2.7-image-pro', constraints: '["t2i"]', priority: 50 },
      ],
      NOW,
      'catalog-v2'
    );
    expect(t2iOnly.createModels[0]).not.toHaveProperty('shadows');
  });
});

describe('registry 投影(PGlite 真迁移链)', () => {
  beforeEach(async () => {
    ({ db: testDb } = await createKernelTestDb());
    // Task 7 persists this target registry state. The Task 2 projector is
    // verified against one configured route per capability, never runtime
    // fallback rows that happen to have a lower priority.
    await testDb
      .update(modelProviderRoute)
      .set({ enabled: false })
      .where(eq(modelProviderRoute.providerSlug, 'openrouter'));
    await testDb
      .update(modelProviderRoute)
      .set({ enabled: false })
      .where(eq(modelProviderRoute.id, 'modal:qwen-image-edit'));
  });

  it('默认投影使用独立的 Create、Variations 与 Edit 模型池', async () => {
    const { createModels, variationModels, editModels } =
      await fetchImageModelCatalog();

    // 生图池:装饰表序;credits = model_price 现行价
    // (0003 + 0019 grok + 0020 模型池对齐 20 连上架)。
    // 0049 起:毛利地板价(credits = max(旧价, ceil(成本/0.012)))。
    // 本哨兵,2026-08-25 随 0054(Wan 3.0 批)补上;数值逐行取自 pv52 行。
    expect(createModels.map((model) => [model.slug, model.credits])).toEqual([
      // 0105(LQW-220):gpt-image-2 按 Quality 分档,credits = 最贵档 High 319
      // (不带 quality 的提交按端点默认 high 实扣),各档见下方 creditsByVariant。
      ['gpt-image-2', 319],
      ['gemini-3.1-flash-lite-image', 54],
      ['gemini-3.1-flash-image', 89],
      ['seedream-5.0-pro', 107],
      ['gemini-3-pro-image', 195],
      ['recraft-v4', 71],
      // (unit='job',unit_cost_usd_est=0.06,effective_at=2026-09-01T00:00:00Z)。
      // 这是保钱哨兵:改这一格必须先改迁移里的价行,反过来不行。
      ['grok-imagine-image-2', 89],
      ['grok-imagine', 107],
      ['seedream-5.0-lite', 54],
      ['seedream-4.5', 71],
      ['kling-3-omni', 54],
      ['gemini-2.5-flash-image', 71],
      ['seedream-4.0', 54],
      ['kling-o1', 54],
      ['flux-kontext-pro', 71],
      ['gpt-image-1.5', 124],
      ['flux-2-pro', 54],
      ['flux-2-klein-9b', 54],
      ['flux-2-max', 107],
      ['flux-2-flex', 89],
      ['flux-1-dev', 54],
      ['flux-1.1-pro', 71],
      ['flux-kontext-max', 124],
      ['juggernaut-flux-pro', 71],
    ]);
    /*
     * flux-2 系:参考图 8 张(0021 /edit 路由回填)+ 1K/2K 显式档;
     * kontext 单图 i2i(max=1)。
     *
     * countMax 于 2026-08-23 撤销(此前显式 1)——端点确实没有 num_images
     * 字段,但那是**端点**上限,不是用户能要几张:适配器按 cap=1 拆批,
     * 8 张 = 8 次提交(见 fal/images.ts splitBatches 与 numImagesCap)。
     */
    const flux2 = createModels.find((model) => model.slug === 'flux-2-pro')!;
    expect([flux2.countMax, flux2.refImagesMax, flux2.i2i]).toEqual([
      undefined,
      8,
      true,
    ]);
    expect(flux2.resolutionTiers).toEqual(['1K', '2K']);
    const kontext = createModels.find(
      (model) => model.slug === 'flux-kontext-pro'
    )!;
    expect(kontext.refImagesMax).toBe(1);
    // 带洞分辨率档(徽章连续前缀表达不了):4.5=[2K,4K]、5.0-lite=[2K,3K]。
    expect(
      createModels.find((model) => model.slug === 'seedream-4.5')!
        .resolutionTiers
    ).toEqual(['2K', '4K']);
    expect(
      createModels.find((model) => model.slug === 'seedream-5.0-lite')!
        .resolutionTiers
    ).toEqual(['2K', '3K']);
    // seedream 的 ref_images_max 已入库(0003),投影必须读 DB 值。
    expect(
      createModels.find((model) => model.slug === 'seedream-4.5')!.refImagesMax
    ).toBe(14);
    const gpt = createModels.find((model) => model.slug === 'gpt-image-2')!;
    expect([gpt.refImagesMax, gpt.refImageMaxMb, gpt.refTotalMaxMb]).toEqual([
      16, 50, 50,
    ]);
    expect(gpt.autoPolishDefault).toBe(true);
    // 真查询要取 variant 列(#538 教训):漏了它分档行全落进不分档组。
    expect(gpt.creditsByVariant).toEqual({
      '~low': 89,
      '~medium': 89,
      '~high': 319,
    });
    expect(
      createModels.find((model) => model.slug === 'gpt-image-1.5')!
        .creditsByVariant
    ).toBeUndefined();

    // 独立展示序，并只发布当前确实有唯一 i2i 路由的条目
    // (z-image-turbo 0138 下架,LQW-302)。
    expect(variationModels.map((model) => [model.slug, model.name])).toEqual([
      ['gpt-image-2', 'GPT Image 2'],
      ['grok-imagine', 'Grok Imagine'],
      ['juggernaut-flux-pro', 'Juggernaut Flux Pro'],
      ['sdxl', 'SDXL'],
    ]);
    expect(variationModels.map((model) => model.slug)).not.toContain(
      'seedream-4.5'
    );
    expect(variationModels.every((model) => model.i2i === true)).toBe(true);
    // 变体池同一份分档价(LQW-220):价签按提交体取档。
    expect(
      variationModels.find((model) => model.slug === 'gpt-image-2')!
        .creditsByVariant
    ).toEqual(gpt.creditsByVariant);

    // 编辑池:0010/0011 seed + 0012 价格修复 + 0052 面额(同上补更)。
    expect(editModels.map((model) => [model.slug, model.credits])).toEqual([
      ['nano-banana-pro-edit', 230],
      ['nano-banana-2-edit', 124],
      ['nano-banana-edit', 71],
    ]);

    // stub 验证桩(0005:live+t2i+validation_only)绝不上架。
    const all = [...createModels, ...editModels].map((model) => model.slug);
    expect(all).not.toContain('stub-pixel');

    // 阿里系 0138 下架(LQW-302):三个池里都不再出现。
    for (const slug of DELISTED_ALIBABA_IMAGE_IDS) {
      expect(all).not.toContain(slug);
      expect(variationModels.map((model) => model.slug)).not.toContain(slug);
    }
    expect(createModels.some((model) => model.available === false)).toBe(false);
  });

  it('legacy keeps 23 cards while parity keeps exact presentation for the 24 live rows', async () => {
    const [models, prices, routes] = await Promise.all([
      testDb
        .select({
          id: canonicalModel.id,
          family: canonicalModel.family,
          displayName: canonicalModel.displayName,
          mediaType: canonicalModel.mediaType,
          capabilities: canonicalModel.capabilities,
          status: canonicalModel.status,
        })
        .from(canonicalModel),
      testDb
        .select({
          canonicalModelId: modelPrice.canonicalModelId,
          credits: modelPrice.credits,
          effectiveAt: modelPrice.effectiveAt,
          variant: modelPrice.variant,
        })
        .from(modelPrice),
      testDb
        .select({
          canonicalModelId: modelProviderRoute.canonicalModelId,
          constraints: modelProviderRoute.constraints,
          priority: modelProviderRoute.priority,
        })
        .from(modelProviderRoute)
        .where(eq(modelProviderRoute.enabled, true)),
    ]);

    /*
     * 取「迁移链上最新一张价行之后一刻」,而不是钉一个日历日期:整仓迁移
     * 跑完后每一行的现行价都生效,投影出来的才是内核真会受理的集合。
     * 旧版这里钉的是 NOW=2026-08-12,于是 0068(effective_at=2026-09-01)
     * 上架的 grok-imagine-image-2 被静默滤掉 —— 下面两个数字看着绿,其实
     * 少覆盖一款。从数据里取,新迁移一落地就自动进这组断言。
     */
    const allPricesActiveAt = new Date(
      Math.max(...prices.map((price) => price.effectiveAt.getTime())) + 1
    );

    const legacy = projectImageCatalog(
      models,
      prices,
      routes,
      allPricesActiveAt,
      'legacy'
    );
    const parity = projectImageCatalog(
      models,
      prices,
      routes,
      allPricesActiveAt,
      'catalog-v2'
    );

    /*
     * 两个数字都跟着 migrations_postgres 走,不是拍的:
     *   parity 30 = EXPECTED_PARITY_32_IDS 的 32 行,扣掉 juggernaut-xl 与
     *     dynavision-xl —— 这两款至今没有可用路由,不为凑数摆 Unavailable 卡;
     *     在册的 5 款(seedream-5.0-pro / gpt-image-1.5 / qwen-image-max /
     *     qwen-image / flux-2-klein-9b),外加 legacy 独有的两张 DB 兜底卡
     *     30 − 5 + 2 = 27。
     * 上一批是 29 / 26;0068(grok-imagine-image-2,#402)不在 parity-only
     * 名单里,两边各 +1。以后上下架模型,这两个数与上面 32 行清单一起动。
     *
     * 0138(LQW-302)下架阿里系 6 款生图条:parity 30 − 6 = 24;legacy 里
     * wan-2.7-image / qwen-image-3 / qwen-image-2 / z-image-turbo 四款本在册、
     * qwen-image-max / qwen-image 两款本就是 parity-only:27 − 4 = 23。
     */
    expect(legacy.createModels).toHaveLength(23);
    expect(parity.createModels).toHaveLength(24);
    // LQW-56 影子档(0100)在两种投影、三个池里都不单列成一行。
    const shadowIds = [
      'recraft-v4-vector',
      'recraft-v4-pro',
      'recraft-v4-pro-vector',
      'wan-2.7-image-pro',
    ];
    for (const catalog of [legacy, parity]) {
      const listed = [
        ...catalog.createModels,
        ...catalog.variationModels,
        ...catalog.editModels,
      ].map((model) => model.slug);
      for (const id of shadowIds) expect(listed).not.toContain(id);
    }
    const parityBySlug = new Map(
      parity.createModels.map((model) => [model.slug, model])
    );
    expect(parityBySlug.get('recraft-v4')!.credits).toBe(71);
    expect(parityBySlug.get('recraft-v4')!.shadows).toEqual([
      { slug: 'recraft-v4-vector', credits: 124 },
      { slug: 'recraft-v4-pro', credits: 372 },
      { slug: 'recraft-v4-pro-vector', credits: 442 },
    ]);
    expect(parity.createModels.map((model) => model.slug)).toEqual(
      EXPECTED_PARITY_32_IDS.filter(
        (id) =>
          !['juggernaut-xl', 'dynavision-xl'].includes(id) &&
          !DELISTED_ALIBABA_IMAGE_IDS.includes(id)
      )
    );
    expect(parity.createModels.map((model) => model.slug)).not.toContain(
      'sdxl'
    );
    expect(
      parity.createModels.every((model) => model.description === model.tagline)
    ).toBe(true);

    const bySlug = new Map(
      parity.createModels.map((model) => [model.slug, model])
    );
    expect(bySlug.has('juggernaut-xl')).toBe(false);
    expect(bySlug.get('seedream-5.0-pro')!.available).toBeUndefined();
    expect(bySlug.get('gpt-image-1.5')!.available).toBeUndefined();
    // gpt-image-1.5 无分辨率档:fal GPT_15 方言忽略 resolutionTier,
    // 摆档位就是假开关(#113 纪律)。
    expect(bySlug.get('gpt-image-1.5')!.resolutionTiers).toBeUndefined();
    expect(bySlug.has('qwen-image')).toBe(false);
  });
});
