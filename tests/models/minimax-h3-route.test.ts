import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createKernelTestDb, type KernelTestDb } from '../kernel/helpers';

let testDb: KernelTestDb;
vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));

beforeEach(async () => {
  ({ db: testDb } = await createKernelTestDb());
});

describe('MiniMax-H3 native route and 768P correction', () => {
  it('keeps only the native direct I2V/T2V route; R2V is blocked and fal is disabled', async () => {
    const s = await import('@/config/db/schema.postgres');
    const [model] = await testDb
      .select()
      .from(s.canonicalModel)
      .where(eq(s.canonicalModel.id, 'minimax-h3'));
    expect(model.status).toBe('live');
    const capabilities = JSON.parse(model.capabilities ?? '{}');
    expect(capabilities).toMatchObject({ t2v: true, i2v: true });
    expect(capabilities.ref2v).toBeUndefined();

    const routes = await testDb
      .select()
      .from(s.modelProviderRoute)
      .where(eq(s.modelProviderRoute.canonicalModelId, 'minimax-h3'));
    const enabled = routes.filter((route) => route.enabled);
    expect(enabled).toHaveLength(1);
    expect(enabled[0]).toMatchObject({
      id: 'minimax:MiniMax-H3',
      providerSlug: 'minimax',
      providerModelId: 'MiniMax-H3',
      priority: 40,
    });
    expect(JSON.parse(enabled[0].constraints ?? '[]')).toEqual(['t2v', 'i2v']);
    expect(routes.filter((route) => route.providerSlug === 'fal').every((route) => !route.enabled)).toBe(true);
  });

  it('appends a 114-credit 768P row (75% floor) and keeps the 0136 history row', async () => {
    const s = await import('@/config/db/schema.postgres');
    const prices = await testDb
      .select()
      .from(s.modelPrice)
      .where(eq(s.modelPrice.canonicalModelId, 'minimax-h3'));
    const rows = (variant: string) =>
      prices
        .filter((price) => price.variant === variant)
        .sort((a, b) => b.effectiveAt.getTime() - a.effectiveAt.getTime());
    expect(rows('768p')[0].credits).toBe(114);
    expect(rows('768p').some((price) => price.credits === 89)).toBe(true);
    expect(rows('768p')[0]).toMatchObject({
      unit: 'second',
      unitCostUsdEst: 0.08,
    });
    expect(rows('2k')[0]).toMatchObject({
      credits: 195,
      unit: 'second',
      unitCostUsdEst: 0.13,
    });
  });
});
