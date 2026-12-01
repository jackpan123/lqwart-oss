import { seedApprovedTestRoute } from '../kernel/supply-fixture';
/**
 * 运行时快照的**服务端加载器**闸 —— 真库(PGlite + 真迁移链)→ 四张表 →
 * 纯投影器 → 快照。要证的是四件事:
 *
 *   1. **定义闸比名录闸严**:seedance-2.0 在名录里全绿(status=live、0049 的
 *      现行价、0046 的唯一 t2v 路由),内核这一侧一条拦截原因都没有,但编译
 *      产物说 `adapter-required` → 暗发布面**可预览、不可选**。Task 10 补上
 *      深链路由后 ROUTE_DEEPLINK_MISSING 消失,只剩 mode 的 ADAPTER_DIALECT_
 *      MISSING;哪天有人把 `selectable` 也改绿,必须是因为 compatibility 真的
 *      到了 `native`,而不是「测试挡路」。
 *      定义自己的 `2026-08-21` —— 取错了缓存标签就不会在换产物时失效。
 *   3. tool 级覆盖钉到一家没有可执行路由的供应商时,routeReady 翻假并给出
 *      NO_ENABLED_ROUTE(绝不静默回落到模型默认路由),且覆盖按 toolSlug 隔离。
 *   4. 快照 JSON 里**没有**任何供给侧字符串(provider slug / provider model
 *      id)—— 这份东西是要发到浏览器的。
 *
 * `next/cache` 在这里被透传掉(加载器裸跑),缓存与失效语义由
 * runtime-catalog-cache.test.ts 单独钉。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { toolProviderOverride } from '@/config/db/schema.postgres';
import type { RuntimeCatalogSnapshot } from '@/shared/contracts/runtime-catalog';

import { createKernelTestDb, type KernelTestDb } from '../kernel/helpers';

let testDb: KernelTestDb;

vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));
/** 透传:本文件测的是「查到了什么、投影成什么」,不是缓存。 */
vi.mock('next/cache', () => ({
  unstable_cache: <T>(fn: T) => fn,
  revalidateTag: vi.fn(),
}));

const { fetchRuntimeCatalogSnapshot } = await import(
  '@/shared/models/runtime-catalog'
);

beforeEach(async () => {
  ({ db: testDb } = await createKernelTestDb());
    await seedApprovedTestRoute(testDb, 'seedance-2.0');
});

function seedanceOf(snapshot: RuntimeCatalogSnapshot) {
  const model = snapshot.models.find((m) => m.modelId === 'seedance-2.0');
  if (!model) throw new Error('seedance-2.0 missing from snapshot');
  return model;
}

describe('fetchRuntimeCatalogSnapshot', () => {
  it('stamps the snapshot with the artifact definition version and its cache tag', async () => {
    const snapshot = await fetchRuntimeCatalogSnapshot('create-video');

    expect(snapshot.toolId).toBe('create-video');
    expect(snapshot.capability).toBe('video.t2v');
    expect(snapshot.definitionVersion).toBe('pilot-v1');
    expect(snapshot.cacheTag).toBe(
      'runtime-catalog:create-video:pilot-v1'
    );
    // 影子绑定之外的模型不进这个面(create-image 的 gpt-image-2 是另一面)。
    expect(snapshot.models.map((m) => m.modelId)).toEqual(['seedance-2.0']);
  });

  it('reads the live registry row, the active price version and the single t2v route', async () => {
    const seedance = seedanceOf(
      await fetchRuntimeCatalogSnapshot('create-video')
    );

    expect(seedance.lifecycle).toBe('live');
    expect(seedance.routeReady).toBe(true);
    expect(seedance.activePrice).toEqual({
      // 现行价 = effective_at 最新一版。0046 的 127/job → 0049(75% 毛利批)
      priceVersionId: 'pv52-seedance-2.0',
      credits: 460,
      unit: 'second',
      effectiveAt: '2026-08-22T00:00:00.000Z',
    });
  });

  it('lets an adapter-required model preview in the dark while it stays unselectable', async () => {
    const snapshot = await fetchRuntimeCatalogSnapshot('create-video');
    const seedance = seedanceOf(snapshot);

    expect(seedance.compatibility).toBe('adapter-required');
    // 内核那六道闸一条没响 —— 拦住它的只有定义闸。
    expect(seedance.blockReasons).toEqual(['DEFINITION_INCOMPATIBLE']);
    expect(seedance.routeReady).toBe(true);
    /*
     * 深链就位(Task 10)之后编译产物从 runtime-required 降到 adapter-required:
     * 影子面摆得出来 → previewable。但 mode 仍然没有精确执行映射,内核不会受理
     * → selectable 必须还是 false。这两个值一起翻绿才是事故:那意味着我们把
     * 「影子 UI 支持」当成了「精确生成支持」,用户点下去必吃拒单。
     */
    expect(seedance.previewable).toBe(true);
    expect(seedance.selectable).toBe(false);
    // 可选的一个都没有 → 默认选中恒 null,绝不回落到点了必拒的那一条;
    // 预览默认则挑得出它(暗发布的深链要靠这个默认落地)。
    expect(snapshot.defaultModelId).toBeNull();
    expect(snapshot.defaultPreviewModelId).toBe('seedance-2.0');
  });

  it('drops routeReady when a tool override pins a provider with no executable route', async () => {
    await testDb.insert(toolProviderOverride).values({
      id: 'ovr-runtime-catalog-test',
      toolSlug: 'create-video',
      canonicalModelId: 'seedance-2.0',
      providerSlug: 'openrouter',
    });

    const seedance = seedanceOf(
      await fetchRuntimeCatalogSnapshot('create-video')
    );

    expect(seedance.routeReady).toBe(false);
    expect(seedance.blockReasons).toContain('NO_ENABLED_ROUTE');
  });

  it('ignores an override belonging to another tool', async () => {
    await testDb.insert(toolProviderOverride).values({
      id: 'ovr-runtime-catalog-other-tool',
      toolSlug: 'create-image',
      canonicalModelId: 'seedance-2.0',
      providerSlug: 'openrouter',
    });

    const seedance = seedanceOf(
      await fetchRuntimeCatalogSnapshot('create-video')
    );

    expect(seedance.routeReady).toBe(true);
    expect(seedance.blockReasons).not.toContain('NO_ENABLED_ROUTE');
  });

  it('never serializes supply-side identifiers into the snapshot', async () => {
    const serialized = JSON.stringify(
      await fetchRuntimeCatalogSnapshot('create-video')
    );

    for (const leak of [
      'providerSlug',
      'providerModelId',
      'bytedance/',
      'fal-ai/',
      'fal-t2v46',
    ]) {
      expect(serialized).not.toContain(leak);
    }
  });
});
