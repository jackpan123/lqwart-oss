import { settleReviewCall } from '@/platform/production/review-ledger';
import { eq } from 'drizzle-orm';
import { beforeEach, expect, it } from 'vitest';

import * as s from '@/config/db/schema.postgres';
import type {
  AutoReviewReport,
  ReviewReceipt,
} from '@/shared/contracts/director-auto-review';

import {
  createKernelTestDb,
  seedUser,
  type KernelTestDb,
} from '../kernel/helpers';

let database: KernelTestDb, userId: string;
const check = {
  result: 'pass' as const,
  severity: 'objective' as const,
  notes: 'ok',
};
const report: AutoReviewReport = {
  accessedMedia: true,
  heardFullAudio: true,
  observedFrameCount: 1,
  transcript: 'hello',
  checks: {
    identity: check,
    wardrobe: check,
    sceneProps: check,
    action: check,
    speaker: check,
    voice: check,
    lipSync: check,
    subtitles: check,
  },
  shots: [],
};
const receipt = (costUsd: number) =>
  ({
    model: 'm',
    requestId: 'r',
    receiptUrl: 'https://media.test/r.json',
    receiptSha256: 'a'.repeat(64),
    report,
    costUsd,
    media: {
      sourceSha256: 'b'.repeat(64),
      sourceOutputKey: 'gen/x.png',
      durationMs: 0,
      frameCount: 1,
      hasAudio: false,
    },
  }) as ReviewReceipt;

beforeEach(async () => {
  ({ db: database } = await createKernelTestDb());
  userId = await seedUser(database);
  await database.insert(s.directorProject).values({ id: 'project', userId });
  await database.insert(s.directorStory).values({
    id: 'story',
    userId,
    projectId: 'project',
    title: 'Episode',
  });
});

async function run(status: string) {
  await database.insert(s.directorProductionRun).values({
    id: 'run',
    userId,
    storyId: 'story',
    billingOwnerType: 'user',
    billingOwnerId: userId,
    requestKey: 'episode:dep',
    requestHash: 'h',
    status,
    budgetLimit: 44000,
    settings: {
      autoReview: { budgetUsd: 10, maxReworksPerStage: 2 },
      reviewCalls: {
        'step-1:primary': {
          stepId: 'step-1',
          phase: 'primary',
          model: 'm',
          sourceHash: 'source',
          reservedUsd: 0.2,
          status: 'reserved',
          startedAt: Date.now(),
        },
      },
    },
  });
}

it('a late review callback cannot revive a cancelled run', async () => {
  await run('cancelled');
  expect(
    await settleReviewCall(database, 'run', 'step-1:primary', 'source', {
      receipt: receipt(5),
    })
  ).toBe(true);
  const [row] = await database
    .select()
    .from(s.directorProductionRun)
    .where(eq(s.directorProductionRun.id, 'run'));
  expect(row.status).toBe('cancelled');
  const calls = (row.settings as any).reviewCalls;
  expect(calls['step-1:primary']).toMatchObject({
    status: 'complete',
    receipt: { costUsd: 5 },
  });
});

it('a cost overrun on a running review still pauses that run', async () => {
  await run('running');
  expect(
    await settleReviewCall(database, 'run', 'step-1:primary', 'source', {
      receipt: receipt(5),
    })
  ).toBe(true);
  const [row] = await database
    .select()
    .from(s.directorProductionRun)
    .where(eq(s.directorProductionRun.id, 'run'));
  expect(row.status).toBe('paused');
  expect(row.error).toContain('exceeded');
});
