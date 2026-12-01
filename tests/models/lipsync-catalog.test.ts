/**
 * Lip-Sync 模型池投影(0048)—— PGlite 真迁移链:0048 跑完后,真表数据
 * aurora 带 Quality Pro 影子价。「前端显示的 = 内核会受理的」防漂移闸,
 * 与 motion-catalog.test.ts 同款(纯函数口径已由那边的三条用例覆盖 ——
 * projectLipSyncCatalog 与 motion 走同一个 projectToolPool)。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { projectLipSyncCatalog } from '@/shared/models/video-catalog';

import { createKernelTestDb, type KernelTestDb } from '../kernel/helpers';

let testDb: KernelTestDb;
vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));

const NOW = new Date('2026-08-19T00:00:00Z');

describe('PGlite 真迁移链(0048 seed → 池)', () => {
  beforeEach(async () => {
    ({ db: testDb } = await createKernelTestDb());
  });

  it('迁移跑完后投影正好 5 条,aurora 带 pro,价与 seed 逐值对上', async () => {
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

    const out = projectLipSyncCatalog(models, prices, routes, NOW);
    expect(
      out.map((m) => ({
        slug: m.slug,
        name: m.name,
        routeSlug: m.routeSlug,
        credits: m.credits,
        pro: m.pro,
      }))
    ).toEqual([
      {
        slug: 'creatify-aurora',
        name: 'Creatify Aurora',
        routeSlug: 'creatify-aurora',
        credits: 47,
        pro: { slug: 'creatify-aurora-pro', credits: 94, unit: 'job' },
      },
      {
        slug: 'sync-lipsync-v3',
        name: 'Lqwart Lip Sync',
        routeSlug: 'house-lipsync',
        credits: 20,
        pro: undefined,
      },
      {
        slug: 'kling-avatar',
        name: 'Kling Avatar',
        routeSlug: 'kling-avatar',
        credits: 38,
        pro: undefined,
      },
      {
        slug: 'kling-lipsync-v1',
        name: 'Kling Lipsync V1',
        routeSlug: 'kling-lipsync-v1',
        credits: 3,
        pro: undefined,
      },
      {
        slug: 'omnihuman-1.5',
        name: 'Byte Plus Omni Human 1.5',
        routeSlug: 'byte-plus-omni-human-1-5',
        credits: 107,
        pro: undefined,
      },
    ]);
  });
});
