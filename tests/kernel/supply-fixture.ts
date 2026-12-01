import { eq } from 'drizzle-orm';

import * as schema from '@/config/db/schema.postgres';

import type { KernelTestDb } from './helpers';

/** Pricing/transport tests explicitly arrange approved fake supply. They must
 * not depend on retired production fal seed rows being enabled. No network IO. */
export async function seedApprovedTestRoute(
  db: KernelTestDb,
  modelId: string,
  provider = 'byteplus'
) {
  await db
    .update(schema.canonicalModel)
    .set({ status: 'live' })
    .where(eq(schema.canonicalModel.id, modelId));
  await db
    .update(schema.modelProviderRoute)
    .set({ enabled: false })
    .where(eq(schema.modelProviderRoute.canonicalModelId, modelId));
  await db
    .insert(schema.modelProviderRoute)
    .values({
      id: `fixture:${modelId}`,
      canonicalModelId: modelId,
      providerSlug: provider,
      providerModelId: `fixture/${modelId}`,
      priority: 1,
      enabled: true,
      constraints: null,
    })
    .onConflictDoUpdate({
      target: schema.modelProviderRoute.id,
      set: { enabled: true, providerSlug: provider },
    });
}
