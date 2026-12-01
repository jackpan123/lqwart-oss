/**
 * Recreate 回填包(`getAssetGenerationInput`)的 SQL 半边 —— PGlite 真库。
 * 关键分支:job.input 完整档 / meta 降级档 / 越权与不存在同回 null /
 * 两种 visualReferences 历史形态归一。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import * as schema from '@/config/db/schema.postgres';

import {
  createKernelTestDb,
  seedUser,
  testId,
  type KernelTestDb,
} from '../kernel/helpers';

let testDb: KernelTestDb;

vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));

vi.stubEnv('NEXT_PUBLIC_MEDIA_BASE_URL', 'https://media.test');
vi.stubEnv('R2_DOMAIN', 'https://uploads.test');
vi.stubEnv('S3_DOMAIN', '');

const { getAssetGenerationInput } = await import(
  '@/shared/models/asset-detail'
);

let userId: string;
let otherUserId: string;

beforeEach(async () => {
  ({ db: testDb } = await createKernelTestDb());
  userId = await seedUser(testDb);
  otherUserId = await seedUser(testDb);
});

async function seedJob(input: Record<string, unknown>): Promise<string> {
  const jobId = testId('job');
  await testDb.insert(schema.job).values({
    id: jobId,
    ownerType: 'user',
    ownerId: userId,
    createdByUserId: userId,
    idempotencyKey: testId('idem'),
    requestHash: testId('hash'),
    capability: 'image.t2i',
    mediaType: 'image',
    canonicalModelId: 'gemini-3.1-flash-lite-image',
    providerRoute: 'fal:google/nano-banana-2-lite',
    priceVersion: 'pv0-gemini-3.1-flash-lite-image',
    creditsCharged: 1,
    reservationId: testId('rsv'),
    input: JSON.stringify(input),
    state: 'SUCCEEDED',
    deadlineAt: new Date(Date.now() + 600_000),
  });
  return jobId;
}

async function seedAsset(opts: {
  jobId?: string | null;
  meta?: { prompt?: string; modelSlug?: string; inputRefs?: string } | false;
}): Promise<string> {
  const id = testId('asset');
  await testDb.insert(schema.mediaAsset).values({
    id,
    ownerType: 'user',
    ownerId: userId,
    jobId: opts.jobId ?? null,
    r2Key: `gen/${id}/o0.png`,
    contentType: 'image/png',
    width: 1024,
    height: 1024,
    state: 'STORED',
  });
  if (opts.meta !== false) {
    await testDb.insert(schema.mediaAssetMeta).values({
      assetId: id,
      source: 'kernel',
      prompt: opts.meta?.prompt ?? null,
      modelSlug: opts.meta?.modelSlug ?? null,
      inputRefs: opts.meta?.inputRefs ?? null,
    });
  }
  return id;
}

describe('getAssetGenerationInput', () => {
  it('restores the references of a generated multi-reference video', async () => {
    const refs = [
      'https://media.test/bag.webp',
      'https://media.test/scene.webp',
    ];
    const jobId = await seedJob({
      tool: 'create-video',
      prompt: 'An elegant adult woman holding the bag',
      toolParams: { referenceImageUrls: refs },
    });
    const assetId = await seedAsset({ jobId });
    expect((await getAssetGenerationInput(userId, assetId))?.refs).toEqual(
      refs
    );
  });
  it('projects the full job.input whitelist, clamping imageCount', async () => {
    const jobId = await seedJob({
      tool: 'create-image',
      prompt: 'a paper crane',
      aspectRatio: '3:4',
      resolutionTier: '2k',
      quality: 'high',
      outputFormat: 'webp',
      imageCount: 9,
      visualReferences: ['https://media.test/gen/a/r.png'],
      secretInternal: 'must-not-leak',
    });
    const assetId = await seedAsset({ jobId });

    const input = await getAssetGenerationInput(userId, assetId);
    expect(input).toEqual({
      prompt: 'a paper crane',
      canonicalModelId: 'gemini-3.1-flash-lite-image',
      aspectRatio: '3:4',
      resolutionTier: '2k',
      quality: 'high',
      outputFormat: 'webp',
      // 上限 8(2026-08-15 由 4 提到 8,与 accept.ts / executor 同值)。
      imageCount: 8,
      refs: ['https://media.test/gen/a/r.png'],
    });
  });

  it('normalizes object-shaped visualReferences to URLs', async () => {
    const jobId = await seedJob({
      prompt: 'p',
      visualReferences: [
        { type: 'image', url: 'https://media.test/gen/b/r.png', name: 'Ref' },
        { imageUrl: 'https://media.test/gen/c/r.png' },
        42,
      ],
    });
    const assetId = await seedAsset({ jobId });

    const input = await getAssetGenerationInput(userId, assetId);
    expect(input?.refs).toEqual([
      'https://media.test/gen/b/r.png',
      'https://media.test/gen/c/r.png',
    ]);
  });

  it('falls back to the meta tier when the asset has no job', async () => {
    const assetId = await seedAsset({
      jobId: null,
      meta: {
        prompt: 'mirror prompt',
        modelSlug: 'gpt-image-2',
        inputRefs: JSON.stringify(['https://media.test/gen/d/r.png']),
      },
    });

    const input = await getAssetGenerationInput(userId, assetId);
    expect(input).toEqual({
      prompt: 'mirror prompt',
      canonicalModelId: 'gpt-image-2',
      aspectRatio: null,
      resolutionTier: null,
      quality: null,
      outputFormat: null,
      imageCount: null,
      refs: ['https://media.test/gen/d/r.png'],
    });
  });

  it('returns null when neither tier has anything', async () => {
    const assetId = await seedAsset({ jobId: null, meta: {} });
    expect(await getAssetGenerationInput(userId, assetId)).toBeNull();
  });

  it('returns null for another user (indistinguishable from missing)', async () => {
    const jobId = await seedJob({ prompt: 'mine' });
    const assetId = await seedAsset({ jobId });
    expect(await getAssetGenerationInput(otherUserId, assetId)).toBeNull();
    expect(await getAssetGenerationInput(userId, 'no-such-asset')).toBeNull();
  });
});
