import { acceptJob } from '@/platform/kernel/accept';
import { and, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';

import * as schema from '@/config/db/schema.postgres';

import {
  createKernelTestDb,
  seedUser,
  testId,
  type KernelTestDb,
} from './helpers';

describe('three-supplier retirement', () => {
  let db: KernelTestDb;
  beforeEach(async () => {
    ({ db } = await createKernelTestDb());
  });
  it('migration disables fal without deleting historical registry and prices', async () => {
    expect(
      await db
        .select()
        .from(schema.modelProviderRoute)
        .where(
          and(
            eq(schema.modelProviderRoute.providerSlug, 'fal'),
            eq(schema.modelProviderRoute.enabled, true)
          )
        )
    ).toHaveLength(0);
    expect(
      (
        await db
          .select()
          .from(schema.modelProviderRoute)
          .where(eq(schema.modelProviderRoute.providerSlug, 'fal'))
      ).length
    ).toBeGreaterThan(100);
    expect((await db.select().from(schema.modelPrice)).length).toBeGreaterThan(
      0
    );
  });
  it('re-enabling a fal route cannot reserve credits or create a job', async () => {
    const ownerId = await seedUser(db);
    await db
      .update(schema.canonicalModel)
      .set({ status: 'live' })
      .where(eq(schema.canonicalModel.id, 'gemini-3-pro-image'));
    await db
      .update(schema.modelProviderRoute)
      .set({ enabled: true })
      .where(eq(schema.modelProviderRoute.id, 'fal:fal-ai/nano-banana-pro'));
    const result = await acceptJob(db, {
      ownerId,
      createdByUserId: ownerId,
      idempotencyKey: testId('retired'),
      capability: 'image.t2i',
      canonicalModelId: 'gemini-3-pro-image',
      input: { prompt: 'test' },
    });
    expect(result).toMatchObject({
      outcome: 'model_unavailable',
      reason: 'NO_ENABLED_ROUTE',
    });
    expect(await db.select().from(schema.job)).toHaveLength(0);
    expect(await db.select().from(schema.creditReservation)).toHaveLength(0);
  });
});
