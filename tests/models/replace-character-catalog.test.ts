/**
 * Replace Character 模型池投影的两个半边:
 *
 *    只剩 motion,绝不能再出现在这个池里(那就是「货不对」的根);
 * ② PGlite 真迁移链:0088 / 0089 跑完后,真表投影出的池必须正好是这 2 条,
 *    价按秒(124 / 248)—— 「前端显示的 = 内核会受理的」防漂移闸。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { projectReplaceCharacterCatalog } from '@/shared/models/video-catalog';

import { createKernelTestDb, type KernelTestDb } from '../kernel/helpers';

let testDb: KernelTestDb;
vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));

const NOW = new Date('2026-09-10T12:00:00Z');
const PAST = new Date('2026-09-09T00:00:00Z');

type Row = { id: string; displayName: string; capabilities: string | null; status: string };

const model = (id: string, over: Partial<Row> = {}): Row => ({
  id,
  displayName: id,
  capabilities: '{"actor":true}',
  status: 'live',
  ...over,
});
const price = (canonicalModelId: string, credits: number) => ({
  canonicalModelId,
  credits,
  unit: 'second',
  effectiveAt: PAST,
});
const route = (canonicalModelId: string, constraints = '["actor"]') => ({
  canonicalModelId,
  constraints,
  priority: 55,
});

const FULL_MODELS = [
  model('wan-animate-replace'),
  model('kling-o1-replace'),
  model('dreamactor-v2', { capabilities: '{"motion":true}' }),
];
const FULL_PRICES = [
  price('wan-animate-replace', 124),
  price('kling-o1-replace', 248),
  price('dreamactor-v2', 107),
];
const FULL_ROUTES = [
  route('wan-animate-replace'),
  route('kling-o1-replace'),
  route('dreamactor-v2', '["motion"]'),
];

describe('projectReplaceCharacterCatalog(纯函数)', () => {
  it('选择器 2 条按设计稿顺序,routeSlug 与设计稿 URL 段逐字一致', () => {
    const out = projectReplaceCharacterCatalog(
      FULL_MODELS,
      FULL_PRICES,
      FULL_ROUTES,
      NOW
    );
    expect(out.map((m) => m.slug)).toEqual([
      'kling-o1-replace',
      'wan-animate-replace',
    ]);
    expect(out.map((m) => m.routeSlug)).toEqual([
      'kling-O1',
      'house-replace-character-body',
    ]);
    expect(out.map((m) => [m.credits, m.unit])).toEqual([
      [248, 'second'],
      [124, 'second'],
    ]);
    expect(out.every((m) => m.flags?.includes('New'))).toBe(true);
  });

  it('dreamactor 就算还挂着 actor 也不进池(装饰表没有它 = 不是这一面的模型)', () => {
    const leaky = FULL_MODELS.map((m) =>
      m.id === 'dreamactor-v2'
        ? { ...m, capabilities: '{"actor":true,"motion":true}' }
        : m
    );
    const leakyRoutes = FULL_ROUTES.map((r) =>
      r.canonicalModelId === 'dreamactor-v2'
        ? { ...r, constraints: '["actor","motion"]' }
        : r
    );
    const out = projectReplaceCharacterCatalog(leaky, FULL_PRICES, leakyRoutes, NOW);
    expect(out.map((m) => m.slug)).toEqual([
      'kling-o1-replace',
      'wan-animate-replace',
    ]);
  });

  it('主条闸不过整条消失(缺价 / 缺路由都算)', () => {
    const noPrice = FULL_PRICES.filter(
      (p) => p.canonicalModelId !== 'kling-o1-replace'
    );
    expect(
      projectReplaceCharacterCatalog(FULL_MODELS, noPrice, FULL_ROUTES, NOW).map(
        (m) => m.slug
      )
    ).toEqual(['wan-animate-replace']);
    const noRoute = FULL_ROUTES.filter(
      (r) => r.canonicalModelId !== 'wan-animate-replace'
    );
    expect(
      projectReplaceCharacterCatalog(FULL_MODELS, FULL_PRICES, noRoute, NOW).map(
        (m) => m.slug
      )
    ).toEqual(['kling-o1-replace']);
  });
});

describe('PGlite 真迁移链(0088 / 0089 seed → 池)', () => {
  beforeEach(async () => {
    ({ db: testDb } = await createKernelTestDb());
  });

  it('迁移跑完后投影正好 2 条,名字 / 每秒价与 seed 逐值对上,dreamactor 不在池里', async () => {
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

    const out = projectReplaceCharacterCatalog(models, prices, routes, NOW);
    expect(
      out.map((m) => ({
        slug: m.slug,
        name: m.name,
        credits: m.credits,
        unit: m.unit,
        routeSlug: m.routeSlug,
      }))
    ).toEqual([
      {
        slug: 'kling-o1-replace',
        name: 'Kling O1 Replace Character',
        credits: 248,
        unit: 'second',
        routeSlug: 'kling-O1',
      },
      {
        slug: 'wan-animate-replace',
        name: 'Lqwart Replace Body',
        credits: 124,
        unit: 'second',
        routeSlug: 'house-replace-character-body',
      },
    ]);
    // 0088:dreamactor 的 actor 位已摘,路由 constraints 同步 —— 两处都得是 motion-only。
    const dreamactor = models.find((m) => m.id === 'dreamactor-v2');
    expect(JSON.parse(dreamactor?.capabilities ?? '{}')).toEqual({ motion: true });
    expect(
      routes
        .filter((r) => r.canonicalModelId === 'dreamactor-v2')
        .map((r) => r.constraints)
    ).toEqual(['["motion"]']);
  });
});
