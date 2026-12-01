/**
 * Motion Sync 模型池投影(0047)的两个半边:
 *
 *    影子条**不进列表**只挂在主条 `pro` 键上、pro 闸不过时主条仍上而 pro
 *    键缺省(Video Mode 回落 Standard,而不是摆一档提交必 400 的 Pro);
 *    内核会受理的」防漂移闸,以后动 seed / 下架模型忘了对齐会当场红。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { projectMotionSyncCatalog } from '@/shared/models/video-catalog';

import { createKernelTestDb, type KernelTestDb } from '../kernel/helpers';

let testDb: KernelTestDb;
vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));

const NOW = new Date('2026-08-19T00:00:00Z');
const PAST = new Date('2026-08-18T00:00:00Z');

type Row = { id: string; displayName: string; capabilities: string | null; status: string };

const model = (id: string, over: Partial<Row> = {}): Row => ({
  id,
  displayName: id,
  capabilities: '{"motion":true}',
  status: 'live',
  ...over,
});
const price = (canonicalModelId: string, credits: number) => ({
  canonicalModelId,
  credits,
  unit: 'job',
  effectiveAt: PAST,
});
const route = (canonicalModelId: string) => ({
  canonicalModelId,
  constraints: '["motion"]',
  priority: 55,
});

const FULL_MODELS = [
  model('kling-v3-motion'),
  model('kling-v3-motion-pro'),
  model('kling-2-6-motion'),
  model('kling-2-6-motion-pro'),
  model('wan-motion'),
  model('dreamactor-v2', { capabilities: '{"actor":true,"motion":true}' }),
];
const FULL_PRICES = [
  price('kling-v3-motion', 84),
  price('kling-v3-motion-pro', 112),
  price('kling-2-6-motion', 47),
  price('kling-2-6-motion-pro', 75),
  price('wan-motion', 22),
  price('dreamactor-v2', 25),
];
const FULL_ROUTES = FULL_MODELS.map((m) =>
  m.id === 'dreamactor-v2'
    ? { canonicalModelId: m.id, constraints: '["actor","motion"]', priority: 55 }
    : route(m.id)
);

describe('projectMotionSyncCatalog(纯函数)', () => {
  it('选择器 3 条按设计稿顺序(wan-motion 已藏,LQW-222),pro 影子条不进列表只挂在主条上', () => {
    const out = projectMotionSyncCatalog(FULL_MODELS, FULL_PRICES, FULL_ROUTES, NOW);
    expect(out.map((m) => m.routeSlug)).toEqual([
      'kling-v3',
      'kling2-6',
      'byte-plus-dreamactor-m2',
    ]);
    expect(out.map((m) => m.slug)).toEqual([
      'kling-v3-motion',
      'kling-2-6-motion',
      'dreamactor-v2',
    ]);
    expect(out[0].pro).toEqual({ slug: 'kling-v3-motion-pro', credits: 112, unit: 'job' });
    expect(out[1].pro).toEqual({ slug: 'kling-2-6-motion-pro', credits: 75, unit: 'job' });
    expect(out[2].pro).toBeUndefined();
  });

  it('pro 影子条闸不过(下架/缺价)时主条仍上而 pro 键缺省', () => {
    const demoted = FULL_MODELS.map((m) =>
      m.id === 'kling-v3-motion-pro' ? { ...m, status: 'deprecated' } : m
    );
    const noPrice = FULL_PRICES.filter(
      (p) => p.canonicalModelId !== 'kling-2-6-motion-pro'
    );
    const out = projectMotionSyncCatalog(demoted, noPrice, FULL_ROUTES, NOW);
    expect(out).toHaveLength(3);
    expect(out[0].pro).toBeUndefined();
    expect(out[1].pro).toBeUndefined();
  });

  it('主条闸不过整条消失(选择器安静少一条是数据问题,不是 UI 兜底)', () => {
    const withoutDream = FULL_ROUTES.filter(
      (r) => r.canonicalModelId !== 'dreamactor-v2'
    );
    const out = projectMotionSyncCatalog(FULL_MODELS, FULL_PRICES, withoutDream, NOW);
    expect(out.map((m) => m.slug)).toEqual([
      'kling-v3-motion',
      'kling-2-6-motion',
    ]);
  });
});

describe('PGlite 真迁移链(0047 seed → 池)', () => {
  beforeEach(async () => {
    ({ db: testDb } = await createKernelTestDb());
  });

  it('迁移跑完后投影正好 3 条,kling 两条各带 pro,价与 seed 逐值对上', async () => {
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

    const out = projectMotionSyncCatalog(models, prices, routes, NOW);
    expect(
      out.map((m) => ({ slug: m.slug, name: m.name, credits: m.credits, pro: m.pro }))
    ).toEqual([
      {
        slug: 'kling-v3-motion',
        name: 'Kling 3.0',
        credits: 84,
        pro: { slug: 'kling-v3-motion-pro', credits: 112, unit: 'job' },
      },
      {
        slug: 'kling-2-6-motion',
        name: 'Kling 2.6',
        credits: 47,
        pro: { slug: 'kling-2-6-motion-pro', credits: 75, unit: 'job' },
      },
      {
        slug: 'dreamactor-v2',
        name: 'DreamActor M2.0',
        credits: 25,
        pro: undefined,
      },
    ]);
  });
});
