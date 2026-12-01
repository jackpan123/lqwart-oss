/**
 * 首页 `Viral Seedance 2.5 Presets` 行的**落点闸** —— 那行写死的
 * `byte-plus-seedance-2-5` 必须真的在 create-video 的 t2v 池里。
 *
 * 为什么要有这条:那行的每张卡都把芯片写死成 `Seedance 2.5`,点下去带的是
 * `stashHandoff({ tool:'create-video', modelRouteSlug:'byte-plus-seedance-2-5' })`
 * (裸路由 + handoff,深链段会随模型上下架 404 —— template-recreate.ts:64-70
 * 那条纪律)。而消费方是:
 *
 *   video-form-panel.tsx:683-692
 *     const model = models.find(e => e.routeSlug === handoff.modelRouteSlug);
 *     if (model) { switchModel(model); … }        ← **没有 else**
 *
 * 查不到就**静默保留默认模型,零报错**。也就是说模型一下架 / 换车道 / 价行
 * effective_at 写到未来,这行的表现是「卡上标着 Seedance 2.5,点进去是别的
 * 模型」—— 没有任何一层会喊。这条测试就是那个喊的人。
 *
 * 闸走的是**真池**,不是装饰表,链路与生产逐段同一条:
 *   create-video-entry.tsx:74  LEGACY_CAPABILITY = 'video.t2v'
 *     → :142 loadLegacyModels(LEGACY_CAPABILITY)
 *     → video-catalog.ts:198 fetchVideoModelCatalog('video.t2v')
 *          三条查询(canonical_model 限 media_type='video' / model_price 全量 /
 *          model_provider_route 限 enabled=true)
 *     → :233-243 projectVideoCatalog(…, new Date(), capability)
 *     → <VideoWorkbench models={…}> → video-form-panel 的那个 find。
 * (形制照 tests/models/video-pool-catalog.test.ts)。所以四道闸——
 * status='live' / 声明了 t2v / 有现行价 / 该能力有唯一最高优先级启用路由——
 * 任一条掉了这里当场红。
 *
 * 两点说明:
 * - `tests/models/` **不在** `test:phase1` 里(package.json:27),CI 的
 *   `gates:phase1` 不跑这个文件 —— 它是合并前本地自查的闸,不是机器强制。
 * - 落点常量在这里是**字面量**,没从 `home/viral-presets.tsx` import:那面
 *   墙的组件属于另一条并行车道,反向依赖会让这条闸跟着它的落盘时间走。
 *   两边的字面量对不上时,红的是组件那侧自己的用例。
 */
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { VIDEO_MODEL_DECOR } from '@/shared/blocks/image-suite/video-decor';
import { VIDEO_TEMPLATE_MODEL_LABELS } from '@/shared/blocks/video-suite/template-recreate';
import { projectVideoCatalog } from '@/shared/models/video-catalog';

import { createKernelTestDb, type KernelTestDb } from '../kernel/helpers';

let testDb: KernelTestDb;
/*
 * 只调纯函数 projectVideoCatalog,但 video-catalog.ts 顶上有 `import { db }`
 * 与 `@/config/db/schema` —— 加载模块就会碰到它们。两条 mock 与
 */
vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));

const VIRAL_ROUTE_SLUG = 'byte-plus-seedance-2-5';
/** 卡片左上角芯片上那行字(template-recreate.ts:36)。 */
const VIRAL_CHIP_LABEL = 'Seedance 2.5';
/** 这条 routeSlug 背后的 canonicalModelId(0046 迁移建的那条)。 */
const VIRAL_CANONICAL_ID = 'seedance-2.5';
/** create-video 面取的池(create-video-entry.tsx:74)。 */
const CREATE_VIDEO_CAPABILITY = 'video.t2v' as const;

describe('装饰层:行里写死的那两个字面量各有出处', () => {
  it('routeSlug 逐字等于 seedance-2.5 的装饰登记', () => {
    expect(VIDEO_MODEL_DECOR[VIRAL_CANONICAL_ID]?.routeSlug).toBe(
      VIRAL_ROUTE_SLUG
    );
  });

  it('芯片文字取自模板标签表,不是首页自造的第二份真相', () => {
    expect(VIDEO_TEMPLATE_MODEL_LABELS[VIRAL_ROUTE_SLUG]).toBe(
      VIRAL_CHIP_LABEL
    );
  });
});

describe('PGlite 真迁移链:byte-plus-seedance-2-5 在 create-video 的 t2v 真池里', () => {
  beforeEach(async () => {
    ({ db: testDb } = await createKernelTestDb());
  });

  async function readRegistryRows() {
    const schema = await import('@/config/db/schema.postgres');
    const [models, prices, routes] = await Promise.all([
      testDb
        .select({
          id: schema.canonicalModel.id,
          displayName: schema.canonicalModel.displayName,
          capabilities: schema.canonicalModel.capabilities,
          status: schema.canonicalModel.status,
        })
        .from(schema.canonicalModel)
        .where(eq(schema.canonicalModel.mediaType, 'video')),
      testDb
        .select({
          canonicalModelId: schema.modelPrice.canonicalModelId,
          credits: schema.modelPrice.credits,
          unit: schema.modelPrice.unit,
          effectiveAt: schema.modelPrice.effectiveAt,
        })
        .from(schema.modelPrice),
      testDb
        .select({
          canonicalModelId: schema.modelProviderRoute.canonicalModelId,
          constraints: schema.modelProviderRoute.constraints,
          priority: schema.modelProviderRoute.priority,
        })
        .from(schema.modelProviderRoute)
        // enabled=false 的休眠逃生行在生产侧就被 where 掉了(:230-232)。
        .where(eq(schema.modelProviderRoute.enabled, true)),
    ]);
    return { models, prices, routes };
  }

  it('t2v 池里恰好一条带这个 routeSlug,且就是 seedance-2.5', async () => {
    const { models, prices, routes } = await readRegistryRows();

    /*
     * `now` 用真实当下,不冻结 —— 生产就是 `new Date()`(:238)。冻结成某个
     * 过去时刻会漏掉最要命的那种下架:价行 effective_at 写到未来时模型静默
     * 不上架、零报错(#289 的教训)。代价是这条闸对时间敏感,那正是它该有的
     * 性质:合并当天在池里,才算在池里。
     */
    const pool = projectVideoCatalog(
      models,
      prices,
      routes,
      new Date(),
      CREATE_VIDEO_CAPABILITY
    );

    const matched = pool.filter((m) => m.routeSlug === VIRAL_ROUTE_SLUG);
    // 恰好一条:两条同 routeSlug 时生产那个 find 取到哪条是位置决定的。
    expect(matched).toHaveLength(1);
    expect(matched[0]).toMatchObject({
      slug: VIRAL_CANONICAL_ID,
      routeSlug: VIRAL_ROUTE_SLUG,
    });
    // 池里的名字是 DB 的 display_name,与芯片那行字同源才不会两处打架。
    expect(matched[0].name).toBe(VIRAL_CHIP_LABEL);
  });

  it('这条断言不是恒真的:池外的 routeSlug 查不到(消费方那个 find 的形状)', async () => {
    const { models, prices, routes } = await readRegistryRows();
    const pool = projectVideoCatalog(
      models,
      prices,
      routes,
      new Date(),
      CREATE_VIDEO_CAPABILITY
    );

    // 与 video-form-panel.tsx:686 同一句;查不到就是 undefined,而它没有 else。
    expect(
      pool.find((m) => m.routeSlug === 'byte-plus-seedance-9-9')
    ).toBeUndefined();
  });

  it('模型一下架,上面那条闸就红(证明它有牙)', async () => {
    const { models, prices, routes } = await readRegistryRows();

    /*
     * 把 seedance-2.5 判成 deprecated —— 「模型下架」在 registry 里的样子
     * (canonical_model.status 的三个合法值之一)。装饰表一个字没动,所以
     * 若这条闸其实是在读装饰表,这里会假绿。
     */
    const delisted = models.map((m) =>
      m.id === VIRAL_CANONICAL_ID ? { ...m, status: 'deprecated' } : m
    );
    const pool = projectVideoCatalog(
      delisted,
      prices,
      routes,
      new Date(),
      CREATE_VIDEO_CAPABILITY
    );

    expect(pool.some((m) => m.routeSlug === VIRAL_ROUTE_SLUG)).toBe(false);
    // 装饰表仍在:说明拦住它的是真池那四道闸,不是这张表。
    expect(VIDEO_MODEL_DECOR[VIRAL_CANONICAL_ID]?.routeSlug).toBe(
      VIRAL_ROUTE_SLUG
    );
  });
});
