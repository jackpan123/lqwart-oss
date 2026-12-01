import { acceptJob } from '@/platform/kernel/accept';
import { settleFailure, settleSuccess } from '@/platform/kernel/settle';
import {
  acceptProductionStep,
  controlProduction,
  createProductionRun,
  getProductionSnapshot,
  PRODUCTION_CREDITS_REQUIRED,
  pumpProductionRun,
  reconcileProductions,
  type FrozenGeneration,
  type ProductionPorts,
  type ProductionShotPlan,
} from '@/platform/production/runtime';
import { and, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import * as s from '@/config/db/schema.postgres';
import type { ProductionStart } from '@/shared/contracts/director-production-run';

import {
  createKernelTestDb,
  jobValues,
  seedUser,
  testId,
  type KernelTestDb,
} from '../kernel/helpers';

let applicationDb: KernelTestDb;
vi.mock('@/core/db', () => ({ db: () => applicationDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));
const {
  startDirectorProduction,
  compileProductionFrame,
  compileProductionVideo,
} = await import('@/shared/models/director-production-run');
const { ensureDirectorAgentSession, claimDirectorAgentTurn } = await import(
  '@/shared/models/director-agent'
);
const { submitDirectorGeneration, landShotVersionFromJob } = await import(
  '@/shared/models/director-media-tools'
);

describe('durable production with the real acceptance and money transactions', () => {
  let db: KernelTestDb,
    userId: string,
    storyId: string,
    plans: ProductionShotPlan[],
    ports: ProductionPorts;
  const frozen: FrozenGeneration = {
    tool: 'create-image',
    canonicalModelId: 'gemini-3-pro-image',
    capability: 'image.t2i',
    input: { prompt: 'a production test frame', n: 1 },
  };
  beforeEach(async () => {
    ({ db } = await createKernelTestDb());
    applicationDb = db;
    userId = await seedUser(db);
    await db
      .update(s.modelProviderRoute)
      .set({ enabled: false })
      .where(eq(s.modelProviderRoute.providerSlug, 'openrouter'));
    await db.insert(s.credit).values({
      id: testId('grant'),
      userId,
      ownerType: 'user',
      ownerId: userId,
      transactionNo: testId('txn'),
      transactionType: 'grant',
      status: 'active',
      credits: 10000,
      remainingCredits: 10000,
    });
    const projectId = testId('project');
    storyId = testId('story');
    const sceneId = testId('scene');
    await db.insert(s.directorProject).values({ id: projectId, userId });
    await db.insert(s.directorStory).values({ id: storyId, userId, projectId });
    await db
      .insert(s.directorScene)
      .values({ id: sceneId, userId, storyId, sortOrder: 'a0' });
    plans = [];
    for (const sortOrder of ['a0', 'a1']) {
      const shotId = testId('shot'),
        revisionId = testId('revision');
      await db.insert(s.directorShot).values({
        id: shotId,
        userId,
        storyId,
        sceneId,
        sortOrder,
        currentSpecRevisionId: revisionId,
      });
      await db.insert(s.directorShotSpecRevision).values({
        id: revisionId,
        userId,
        storyId,
        shotId,
        revision: 1,
        inputHash: revisionId,
        spec: {},
      });
      plans.push({
        shotId,
        revisionId,
        frame: frozen,
        video: { modelSlug: 'test-video', duration: 5 },
      });
    }
    ports = {
      compileVideo: vi.fn(async () => frozen),
      enqueue: vi.fn(async () => undefined),
      wake: vi.fn(async () => undefined),
      assetUrl: (key) => `https://media.test/${key}`,
    };
  });
  function start(
    budgetLimit = 1000,
    selected = plans,
    owner?: { ownerType: 'user' | 'organization'; ownerId: string }
  ) {
    return createProductionRun(
      db,
      userId,
      storyId,
      {
        requestKey: 'test-start-key',
        shotIds: selected.map((plan) => plan.shotId),
        imageModelSlug: 'gemini-3-pro-image',
        videoModelSlug: 'test-video',
        resolution: '720p',
        budgetLimit,
      },
      selected,
      owner
    );
  }
  async function claimed(runId: string, generation = 1) {
    await db
      .update(s.directorProductionRun)
      .set({ generation, leaseUntil: new Date(Date.now() + 120000) })
      .where(eq(s.directorProductionRun.id, runId));
  }
  async function frames(runId: string) {
    return db
      .select()
      .from(s.directorProductionStep)
      .where(
        and(
          eq(s.directorProductionStep.runId, runId),
          eq(s.directorProductionStep.stage, 'frame')
        )
      );
  }
  async function complete(jobId: string, contentType = 'image/png') {
    const [job] = await db.select().from(s.job).where(eq(s.job.id, jobId));
    await db.update(s.job).set({ state: 'RUNNING' }).where(eq(s.job.id, jobId));
    await db.insert(s.mediaAsset).values({
      id: testId('asset'),
      ownerType: job.ownerType,
      ownerId: job.ownerId,
      jobId,
      r2Key: `${jobId}.png`,
      contentType,
      durationMs: 5000,
    });
    await settleSuccess(db, {
      jobId,
      reservationId: job.reservationId!,
      ownerId: job.ownerId,
      ownerType: job.ownerType as 'user' | 'organization',
      credits: job.creditsCharged,
    });
  }
  it('pauses before charging, then resumes the same candidates after top-up without a browser', async () => {
    await db.update(s.credit).set({ remainingCredits: 0 });
    const run = await start();
    await pumpProductionRun(db, run.id, 0, ports);
    expect(await db.select().from(s.job)).toHaveLength(0);
    expect(await db.select().from(s.creditReservation)).toHaveLength(0);
    expect(
      (await getProductionSnapshot(db, userId, storyId))?.run
    ).toMatchObject({
      status: 'paused',
      awaitingCredits: true,
      error: PRODUCTION_CREDITS_REQUIRED,
    });
    const before = await frames(run.id);
    await reconcileProductions(db, ports);
    expect(await db.select().from(s.job)).toHaveLength(0);
    await db.update(s.credit).set({ remainingCredits: 1000 });
    await reconcileProductions(db, ports);
    expect(await db.select().from(s.job)).toHaveLength(2);
    expect((await frames(run.id)).map((s) => [s.id, s.candidateNo])).toEqual(
      before.map((s) => [s.id, s.candidateNo])
    );
    await reconcileProductions(db, ports);
    expect(await db.select().from(s.job)).toHaveLength(2);
    expect(await db.select().from(s.creditReservation)).toHaveLength(2);
  });

  it('a top-up cannot revive a cancelled credit pause', async () => {
    await db.update(s.credit).set({ remainingCredits: 0 });
    const run = await start();
    await pumpProductionRun(db, run.id, 0, ports);
    await controlProduction(db, userId, run.id, 'cancel');
    await db.update(s.credit).set({ remainingCredits: 1000 });
    await reconcileProductions(db, ports);
    expect((await getProductionSnapshot(db, userId, storyId))?.run.status).toBe(
      'cancelled'
    );
    expect(await db.select().from(s.job)).toHaveLength(0);
  });

  it('omitted production cap uses the credit account, while explicit caps remain binding', async () => {
    const run = await createProductionRun(
      db,
      userId,
      storyId,
      {
        requestKey: 'balance-funded-plan',
        shotIds: plans.map((p) => p.shotId),
        imageModelSlug: 'gemini-3-pro-image',
        videoModelSlug: 'test-video',
        resolution: '720p',
      },
      plans
    );
    // The legacy non-null column is not an allowance in balance mode.
    await db
      .update(s.directorProductionRun)
      .set({ budgetLimit: 1 })
      .where(eq(s.directorProductionRun.id, run.id));
    await pumpProductionRun(db, run.id, 0, ports);
    expect(await db.select().from(s.job)).toHaveLength(2);
    expect(
      (await getProductionSnapshot(db, userId, storyId))?.run
    ).toMatchObject({ fundingMode: 'balance', committedCredits: 390 });
  });

  it('deduplicates start and duplicate task deliveries without a browser', async () => {
    const run = await start();
    expect((await start()).id).toBe(run.id);
    await Promise.all([
      pumpProductionRun(db, run.id, 0, ports),
      pumpProductionRun(db, run.id, 0, ports),
    ]);
    expect(await db.select().from(s.job)).toHaveLength(2);
    expect(await db.select().from(s.creditReservation)).toHaveLength(2);
    expect(await db.select().from(s.jobAttempt)).toHaveLength(2);
    expect(ports.wake).toHaveBeenCalled();
    const current = await getProductionSnapshot(db, userId, storyId);
    expect(current?.run.committedCredits).toBe(390);
  });
  it('serializes parallel accepts under the run budget and rolls back the rejected job/hold', async () => {
    const run = await start(250);
    await claimed(run.id);
    const steps = await frames(run.id);
    const results = await Promise.allSettled(
      steps.map((step) =>
        acceptProductionStep(db, run.id, userId, step.id, 1, frozen)
      )
    );
    expect(
      results.filter((result) => result.status === 'fulfilled')
    ).toHaveLength(1);
    expect(
      results.filter((result) => result.status === 'rejected')
    ).toHaveLength(1);
    expect(await db.select().from(s.job)).toHaveLength(1);
    expect(await db.select().from(s.creditReservation)).toHaveLength(1);
    expect(await db.select().from(s.jobAttempt)).toHaveLength(1);
    expect(
      (await getProductionSnapshot(db, userId, storyId))?.run.committedCredits
    ).toBe(195);
  });
  it('recovers an ambiguous start without revalidating changed model or shot inputs', async () => {
    const run = await start();
    const input = run.settings as ProductionStart;
    const owner = { ownerType: 'user' as const, ownerId: userId };
    expect(
      (await startDirectorProduction(userId, storyId, input, owner)).id
    ).toBe(run.id);
    await expect(
      startDirectorProduction(
        userId,
        storyId,
        { ...input, budgetLimit: 1500 },
        owner
      )
    ).rejects.toThrow('different plan');
    expect(await db.select().from(s.directorProductionRun)).toHaveLength(1);
    expect(await db.select().from(s.job)).toHaveLength(0);
  });
  it('resumes a committed job after dispatch loss, without a new paid identity', async () => {
    const run = await start(1000, plans.slice(0, 1));
    await claimed(run.id);
    const [step] = await frames(run.id);
    const result = await acceptProductionStep(
      db,
      run.id,
      userId,
      step.id,
      1,
      frozen
    );
    expect(result?.outcome).toBe('accepted');
    await db
      .update(s.directorProductionRun)
      .set({ leaseUntil: new Date(0), nextWakeAt: new Date(0) })
      .where(eq(s.directorProductionRun.id, run.id));
    await reconcileProductions(db, ports);
    expect(await db.select().from(s.job)).toHaveLength(1);
    expect(await db.select().from(s.creditReservation)).toHaveLength(1);
    const [attempt] = await db.select().from(s.jobAttempt);
    expect(attempt.dispatchState).toBe('PENDING');
    expect((await frames(run.id))[0].jobId).toBe(
      result && 'job' in result ? result.job.id : null
    );
  });
  it('fences expired workers and cancellation against later acceptance', async () => {
    const run = await start();
    const [step] = await frames(run.id);
    await claimed(run.id, 2);
    expect(
      await acceptProductionStep(db, run.id, userId, step.id, 1, frozen)
    ).toBeNull();
    await controlProduction(db, userId, run.id, 'cancel');
    expect(
      await acceptProductionStep(db, run.id, userId, step.id, 2, frozen)
    ).toBeNull();
    expect(await db.select().from(s.job)).toHaveLength(0);
    expect(await db.select().from(s.creditReservation)).toHaveLength(0);
  });
  it('blocks legacy/direct form bypass but preserves unrelated media generation', async () => {
    const run = await start();
    const session = await ensureDirectorAgentSession(userId, storyId);
    expect(await claimDirectorAgentTurn(userId, session!.id)).toBe(false);
    expect(
      (
        await submitDirectorGeneration({
          userId,
          storyId,
          shotId: plans[0].shotId,
          tool: 'create-image',
          modelSlug: frozen.canonicalModelId,
          input: frozen.input,
        })
      ).ok
    ).toBe(false);
    const params = {
      ownerId: userId,
      createdByUserId: userId,
      idempotencyKey: testId('bypass'),
      canonicalModelId: frozen.canonicalModelId,
      capability: frozen.capability,
      input: {
        ...frozen.input,
        toolParams: { directorShotId: plans[0].shotId },
      },
    };
    expect((await acceptJob(db, params)).outcome).toBe('conflict');
    expect(
      (
        await acceptJob(db, {
          ...params,
          idempotencyKey: testId('unrelated'),
          input: frozen.input,
        })
      ).outcome
    ).toBe('accepted');
    await controlProduction(db, userId, run.id, 'cancel');
    expect(await claimDirectorAgentTurn(userId, session!.id)).toBe(true);
    expect(
      (
        await acceptJob(db, {
          ...params,
          idempotencyKey: testId('after-cancel'),
        })
      ).outcome
    ).toBe('accepted');
  });
  it('collects once, requires real review, and unlocks only the selected frame video', async () => {
    const run = await start(1000, plans.slice(0, 1));
    await pumpProductionRun(db, run.id, 0, ports);
    const [frame] = await frames(run.id);
    await complete(frame.jobId!);
    await pumpProductionRun(db, run.id, 1, ports);
    let snapshot = (await getProductionSnapshot(db, userId, storyId))!;
    expect(snapshot.run.status).toBe('waiting_review');
    const review = snapshot.steps.find(
      (step) => step.stage === 'frame_review'
    )!;
    expect(review.status).toBe('waiting_review');
    expect(review.resultUrl).toContain(frame.jobId!);
    expect(await db.select().from(s.directorShotVersion)).toHaveLength(1);
    await expect(
      controlProduction(db, userId, run.id, 'resume')
    ).rejects.toThrow('Only a paused');
    const selected = await controlProduction(
      db,
      userId,
      run.id,
      'select',
      review.id
    );
    expect(
      (await controlProduction(db, userId, run.id, 'select', review.id))
        .generation
    ).toBe(selected.generation);
    await pumpProductionRun(db, run.id, selected.generation, ports);
    expect(ports.compileVideo).toHaveBeenCalledTimes(1);
    expect(await db.select().from(s.job)).toHaveLength(2);
    const [shot] = await db
      .select()
      .from(s.directorShot)
      .where(eq(s.directorShot.id, plans[0].shotId));
    expect(shot.activeVersionId).toBe(review.resultVersionId);
  });
  it('reuses a candidate landed by the legacy collector without automatic selection', async () => {
    const run = await start(1000, plans.slice(0, 1));
    await pumpProductionRun(db, run.id, 0, ports);
    const [frame] = await frames(run.id);
    await complete(frame.jobId!);
    const landed = await landShotVersionFromJob(
      userId,
      frame.shotId!,
      frame.jobId!,
      {
        jobId: frame.jobId!,
        status: 'SUCCEEDED',
        terminal: true,
        error: null,
        assets: [
          {
            url: `https://media.test/${frame.jobId}.png`,
            contentType: 'image/png',
            durationMs: null,
            width: null,
            height: null,
          },
        ],
      }
    );
    expect(landed?.created).toBe(true);
    const [shot] = await db
      .select()
      .from(s.directorShot)
      .where(eq(s.directorShot.id, frame.shotId!));
    expect(shot.activeVersionId).toBeNull();
    await pumpProductionRun(db, run.id, 1, ports);
    const snapshot = (await getProductionSnapshot(db, userId, storyId))!;
    expect(
      snapshot.steps.find((step) => step.id === frame.id)?.resultVersionId
    ).toBe(landed?.versionId);
    expect(await db.select().from(s.directorShotVersion)).toHaveLength(1);
  });
  it.each([false, true])(
    'recovers missing legacy lip-sync lineage but rejects conflicts (%s)',
    async (conflict) => {
      const run = await start(1000, plans.slice(0, 1));
      await pumpProductionRun(db, run.id, 0, ports);
      const [frame] = await frames(run.id);
      await complete(frame.jobId!, 'video/mp4');
      const input = {
        ...(frame.input as object),
        lineId: 'line',
        lineRevisionId: 'performance',
        audioRevisionId: 'audio-revision',
        input: {
          toolParams: {
            directorDialogueAudioAssetId: 'audio-asset',
            directorSourceVersionId: 'source-video',
          },
        },
      };
      await db
        .update(s.directorProductionStep)
        .set({ stage: 'lipsync', input })
        .where(eq(s.directorProductionStep.id, frame.id));
      await db.insert(s.directorShotVersion).values({
        id: 'legacy-lip',
        userId,
        storyId,
        shotId: frame.shotId!,
        shotSpecRevisionId: frame.shotSpecRevisionId,
        type: 'video',
        source: 'generated',
        jobId: frame.jobId,
        resourceUrl: `https://media.test/${frame.jobId}.png`,
        resourceMetadata: {
          width: 720,
          ...(conflict
            ? { directorDialogueAudioRevisionId: 'different-audio' }
            : {}),
        },
      });
      await pumpProductionRun(db, run.id, 1, ports);
      const [version] = await db
        .select()
        .from(s.directorShotVersion)
        .where(eq(s.directorShotVersion.id, 'legacy-lip'));
      const snapshot = (await getProductionSnapshot(db, userId, storyId))!;
      if (conflict) {
        expect(version.resourceMetadata).toMatchObject({
          directorDialogueAudioRevisionId: 'different-audio',
        });
        expect(
          snapshot.steps.find((s) => s.id === frame.id)?.resultVersionId
        ).toBeNull();
      } else {
        expect(version.resourceMetadata).toMatchObject({
          width: 720,
          dialogueAudioTrack: 'vo',
          directorDialogueLineId: 'line',
          directorDialoguePerformanceKey: 'performance',
          directorDialogueAudioRevisionId: 'audio-revision',
          directorDialogueAudioAssetId: 'audio-asset',
          directorSourceVersionId: 'source-video',
        });
        expect(
          snapshot.steps.find((s) => s.id === frame.id)?.resultVersionId
        ).toBe('legacy-lip');
      }
      expect(await db.select().from(s.directorShotVersion)).toHaveLength(1);
      expect(await db.select().from(s.job)).toHaveLength(1);
    }
  );
  it('rejects a 720 lip-sync result as 768 before it is accepted', async () => {
    const run = await start(1000, plans.slice(0, 1));
    await db
      .update(s.directorProductionRun)
      .set({
        settings: {
          ...(run.settings as ProductionStart),
          resolution: '768p',
        },
      })
      .where(eq(s.directorProductionRun.id, run.id));
    await pumpProductionRun(db, run.id, 0, ports);
    const [frame] = await frames(run.id);
    await complete(frame.jobId!, 'video/mp4');
    const input = {
      ...(frame.input as object),
      lineId: 'line',
      lineRevisionId: 'performance',
      audioRevisionId: 'audio-revision',
      input: {
        toolParams: {
          directorDialogueAudioAssetId: 'audio-asset',
          directorSourceVersionId: 'source-video',
        },
      },
    };
    await db
      .update(s.directorProductionStep)
      .set({ stage: 'lipsync', input })
      .where(eq(s.directorProductionStep.id, frame.id));
    await db.insert(s.directorShotVersion).values({
      id: 'low-lip',
      userId,
      storyId,
      shotId: frame.shotId!,
      shotSpecRevisionId: frame.shotSpecRevisionId,
      type: 'video',
      source: 'generated',
      jobId: frame.jobId,
      resourceUrl: `https://media.test/${frame.jobId}.png`,
      resourceMetadata: { width: 720, height: 1280 },
    });
    await pumpProductionRun(db, run.id, 1, ports);
    const snapshot = (await getProductionSnapshot(db, userId, storyId))!;
    const step = snapshot.steps.find((entry) => entry.id === frame.id);
    expect(step?.status).toBe('failed');
    expect(step?.error).toMatch(/below the 768p short edge/);
  });
  it('retains late results as history after shot changes without activation', async () => {
    const run = await start(1000, plans.slice(0, 1));
    await pumpProductionRun(db, run.id, 0, ports);
    const [frame] = await frames(run.id);
    await complete(frame.jobId!);
    await db
      .update(s.directorShot)
      .set({ currentSpecRevisionId: 'new-revision' })
      .where(eq(s.directorShot.id, plans[0].shotId));
    await pumpProductionRun(db, run.id, 1, ports);
    const snapshot = (await getProductionSnapshot(db, userId, storyId))!;
    expect(snapshot.run.status).toBe('paused');
    expect(snapshot.steps.find((step) => step.id === frame.id)?.status).toBe(
      'stale'
    );
    const [shot] = await db
      .select()
      .from(s.directorShot)
      .where(eq(s.directorShot.id, plans[0].shotId));
    expect(shot.activeVersionId).toBeNull();
    const [version] = await db.select().from(s.directorShotVersion);
    expect(version.shotSpecRevisionId).toBe(plans[0].revisionId);
    await expect(
      controlProduction(db, userId, run.id, 'resume')
    ).rejects.toThrow('revised plan');
  });
  it('continues independent automatic work after a failed shot without unlocking its descendants', async () => {
    const run = await start();
    await db
      .update(s.directorProductionRun)
      .set({
        settings: {
          ...(run.settings as ProductionStart),
          autoReview: { budgetUsd: 10, maxReworksPerStage: 2 },
        },
      })
      .where(eq(s.directorProductionRun.id, run.id));
    ports.executeFree = vi.fn(async () => ({ status: 'succeeded' as const }));
    await pumpProductionRun(db, run.id, 0, ports);
    const [first, second] = await frames(run.id);
    const [failedJob] = await db
      .select()
      .from(s.job)
      .where(eq(s.job.id, first.jobId!));
    await db
      .update(s.job)
      .set({ state: 'RUNNING' })
      .where(eq(s.job.id, failedJob.id));
    await settleFailure(db, {
      jobId: failedJob.id,
      reservationId: failedJob.reservationId,
      from: 'RUNNING',
      errorCode: 'TEST_FAILURE',
    });
    await complete(second.jobId!);
    await pumpProductionRun(db, run.id, 1, ports);
    let snapshot = (await getProductionSnapshot(db, userId, storyId))!;
    expect(snapshot.run.status).toBe('running');
    expect(
      snapshot.steps.find(
        (step) => step.shotId === first.shotId && step.stage === 'frame'
      )?.status
    ).toBe('failed');
    expect(
      snapshot.steps.find(
        (step) => step.shotId === first.shotId && step.stage === 'frame_review'
      )?.status
    ).toBe('pending');
    expect(
      snapshot.steps.find(
        (step) => step.shotId === first.shotId && step.stage === 'video'
      )?.status
    ).toBe('pending');
    expect(
      snapshot.steps.find(
        (step) => step.shotId === second.shotId && step.stage === 'video'
      )?.status
    ).toBe('ready');
    await pumpProductionRun(db, run.id, 2, ports);
    snapshot = (await getProductionSnapshot(db, userId, storyId))!;
    const video = snapshot.steps.find(
      (step) => step.shotId === second.shotId && step.stage === 'video'
    )!;
    expect(video.status).toBe('waiting_external');
    expect(await db.select().from(s.job)).toHaveLength(3);
    expect(await db.select().from(s.creditReservation)).toHaveLength(3);
    await complete(video.jobId!, 'video/mp4');
    await pumpProductionRun(db, run.id, 3, ports);
    snapshot = (await getProductionSnapshot(db, userId, storyId))!;
    expect(snapshot.run.status).toBe('paused');
    const [finishedRun] = await db
      .select()
      .from(s.directorProductionRun)
      .where(eq(s.directorProductionRun.id, run.id));
    expect(finishedRun.nextWakeAt).toBeNull();
    expect(snapshot.run.committedCredits).toBe(390);
    expect(snapshot.steps.find((step) => step.id === video.id)?.status).toBe(
      'succeeded'
    );
    expect(
      snapshot.steps.find(
        (step) => step.shotId === first.shotId && step.stage === 'video'
      )?.jobId
    ).toBeNull();
  });

  it('pauses instead of polling or charging a ready video blocked by failed dialogue review', async () => {
    const run = await start(1000, plans.slice(0, 1));
    await db
      .update(s.directorProductionRun)
      .set({
        settings: {
          ...(run.settings as ProductionStart),
          autoReview: { budgetUsd: 10, maxReworksPerStage: 2 },
        },
      })
      .where(eq(s.directorProductionRun.id, run.id));
    ports.executeFree = vi.fn(async () => ({ status: 'succeeded' as const }));
    await pumpProductionRun(db, run.id, 0, ports);
    const [frame] = await frames(run.id);
    await complete(frame.jobId!);
    await db.insert(s.directorProductionStep).values({
      id: testId('failed-audio-review'),
      runId: run.id,
      shotId: frame.shotId,
      subjectType: 'dialogue',
      subjectId: 'line-1',
      stage: 'dialogue_review',
      status: 'failed',
      input: {},
      inputHash: 'failed-audio-review',
      error: 'Wrong spoken word',
    });
    await pumpProductionRun(db, run.id, 1, ports);
    const snapshot = (await getProductionSnapshot(db, userId, storyId))!;
    expect(snapshot.run.status).toBe('paused');
    const video = snapshot.steps.find((step) => step.stage === 'video')!;
    expect(video.status).toBe('ready');
    expect(video.jobId).toBeNull();
    expect(await db.select().from(s.job)).toHaveLength(1);
    expect(await db.select().from(s.creditReservation)).toHaveLength(1);
    const [paused] = await db
      .select()
      .from(s.directorProductionRun)
      .where(eq(s.directorProductionRun.id, run.id));
    expect(paused.nextWakeAt).toBeNull();
  });

  it('does not resume a failed production by selecting another valid review', async () => {
    const run = await start();
    await pumpProductionRun(db, run.id, 0, ports);
    const [first, second] = await frames(run.id);
    await complete(first.jobId!);
    await pumpProductionRun(db, run.id, 1, ports);
    const [failedJob] = await db
      .select()
      .from(s.job)
      .where(eq(s.job.id, second.jobId!));
    await db
      .update(s.job)
      .set({ state: 'RUNNING' })
      .where(eq(s.job.id, failedJob.id));
    await settleFailure(db, {
      jobId: failedJob.id,
      reservationId: failedJob.reservationId,
      from: 'RUNNING',
      errorCode: 'TEST_FAILURE',
    });
    await pumpProductionRun(db, run.id, 2, ports);
    const snapshot = (await getProductionSnapshot(db, userId, storyId))!;
    expect(snapshot.run.status).toBe('paused');
    const review = snapshot.steps.find(
      (step) => step.shotId === first.shotId && step.stage === 'frame_review'
    )!;
    const selected = await controlProduction(
      db,
      userId,
      run.id,
      'select',
      review.id
    );
    expect(selected.status).toBe('paused');
    expect(selected.nextWakeAt).toBeNull();
    await pumpProductionRun(db, run.id, selected.generation, ports);
    expect(await db.select().from(s.job)).toHaveLength(2);
    await expect(
      controlProduction(db, userId, run.id, 'resume')
    ).rejects.toThrow('revised plan');
  });
  it('freezes workspace billing and never spends the personal pool for a workspace run', async () => {
    const orgId = testId('org');
    await db.insert(s.credit).values({
      id: testId('team-grant'),
      userId,
      ownerType: 'organization',
      ownerId: orgId,
      transactionNo: testId('txn'),
      transactionType: 'grant',
      status: 'active',
      credits: 1000,
      remainingCredits: 1000,
    });
    const run = await start(1000, plans.slice(0, 1), {
      ownerType: 'organization',
      ownerId: orgId,
    });
    await pumpProductionRun(db, run.id, 0, ports);
    const [job] = await db.select().from(s.job);
    const [hold] = await db.select().from(s.creditReservation);
    expect(job.ownerType).toBe('organization');
    expect(job.ownerId).toBe(orgId);
    expect(job.createdByUserId).toBe(userId);
    expect(hold.ownerId).toBe(orgId);
    expect(hold.ownerType).toBe('organization');
    expect(
      (await getProductionSnapshot(db, userId, storyId))?.run.committedCredits
    ).toBe(195);
  });
  it('blocks production start while an organization-owned legacy job is dispatching', async () => {
    const orgId = testId('org');
    await db.insert(s.credit).values({
      id: testId('team-grant'),
      userId,
      ownerType: 'organization',
      ownerId: orgId,
      transactionNo: testId('txn'),
      transactionType: 'grant',
      status: 'active',
      credits: 1000,
      remainingCredits: 1000,
    });
    const result = await acceptJob(db, {
      ownerType: 'organization',
      ownerId: orgId,
      createdByUserId: userId,
      idempotencyKey: testId('legacy'),
      ...frozen,
      input: {
        ...frozen.input,
        toolParams: {
          directorStoryId: storyId,
          directorShotId: plans[0].shotId,
        },
      },
    });
    expect(result.outcome).toBe('accepted');
    if (result.outcome !== 'accepted')
      throw new Error('fixture acceptance failed');
    await db
      .update(s.job)
      .set({ state: 'DISPATCHING' })
      .where(eq(s.job.id, result.job.id));
    await expect(start()).rejects.toThrow('current media job');
    expect(await db.select().from(s.directorProductionRun)).toHaveLength(0);
    expect(await db.select().from(s.job)).toHaveLength(1);
  });
  it('rejects cross-user run control and foreign selected versions', async () => {
    const run = await start(1000, plans.slice(0, 1));
    const other = await seedUser(db);
    await expect(
      controlProduction(db, other, run.id, 'cancel')
    ).rejects.toThrow('not found');
    expect(await getProductionSnapshot(db, other, storyId)).toBeNull();
    await pumpProductionRun(db, run.id, 0, ports);
    const [frame] = await frames(run.id);
    await complete(frame.jobId!);
    await pumpProductionRun(db, run.id, 1, ports);
    const snapshot = (await getProductionSnapshot(db, userId, storyId))!;
    const review = snapshot.steps.find(
      (step) => step.stage === 'frame_review'
    )!;
    await db
      .update(s.directorShotVersion)
      .set({ shotSpecRevisionId: 'different' })
      .where(eq(s.directorShotVersion.id, review.resultVersionId!));
    await expect(
      controlProduction(db, userId, run.id, 'select', review.id)
    ).rejects.toThrow('unavailable for this shot');
  });

  it('reuses an owned legacy video after the scene gains a location, but validates any new frame', async () => {
    const plan = plans[0];
    const [shot] = await db
      .select()
      .from(s.directorShot)
      .where(eq(s.directorShot.id, plan.shotId));
    await db
      .update(s.directorScene)
      .set({ productionPlan: { locationAnchorId: 'new-room' } as any })
      .where(eq(s.directorScene.id, shot.sceneId));
    await db
      .update(s.directorShotSpecRevision)
      .set({
        spec: {
          schemaVersion: 1,
          cast: [],
          location: null,
          props: [],
          camera: { framing: 'close', angle: 'eye level', movement: 'still' },
          action: 'A quiet room',
          targetDurationMs: 5000,
          aspectRatio: '16:9',
          continuity: { mode: 'independent' },
        },
      })
      .where(eq(s.directorShotSpecRevision.id, plan.revisionId));
    const sourceJob = jobValues(userId, {
      state: 'SUCCEEDED',
      capability: 'video.i2v',
      mediaType: 'video',
      input: JSON.stringify({
        toolParams: { directorSourceVersionId: 'old-frame' },
      }),
    });
    await db.insert(s.job).values(sourceJob);
    const common = {
      userId,
      storyId,
      shotId: plan.shotId,
      shotSpecRevisionId: plan.revisionId,
      source: 'generated',
    };
    await db.insert(s.directorShotVersion).values([
      {
        ...common,
        id: 'old-frame',
        type: 'image',
        resourceUrl: 'https://media.test/frame.png',
      },
      {
        ...common,
        id: 'old-video',
        type: 'video',
        resourceUrl: 'https://media.test/video.mp4',
        jobId: sourceJob.id,
      },
    ]);
    await db
      .update(s.directorShot)
      .set({ activeVersionId: 'old-video' })
      .where(eq(s.directorShot.id, plan.shotId));
    const input = {
      requestKey: 'reuse-legacy',
      shotIds: [plan.shotId],
      imageModelSlug: 'gemini-3-pro-image',
      videoModelSlug: 'seedance-1.5-pro',
      resolution: '720p',
      budgetLimit: 3000,
      reuseSelected: true,
    };
    vi.stubEnv('NEXT_PUBLIC_MEDIA_BASE_URL', 'https://media.test');
    try {
      const run = await startDirectorProduction(userId, storyId, input, {
        ownerType: 'user',
        ownerId: userId,
      });
      const snapshot = (await getProductionSnapshot(db, userId, storyId))!;
      expect(snapshot.steps.every((step) => step.status === 'succeeded')).toBe(
        true
      );
      expect(
        snapshot.steps.find((step) => step.stage === 'frame')?.resultVersionId
      ).toBe('old-frame');
      expect(
        snapshot.steps.find((step) => step.stage === 'video')?.resultVersionId
      ).toBe('old-video');
      const [frame] = await frames(run.id);
      await expect(compileProductionFrame(run, frame)).rejects.toThrow(
        'another location plate'
      );
      expect(await db.select().from(s.job)).toHaveLength(1);
      await controlProduction(db, userId, run.id, 'cancel');
      await expect(
        startDirectorProduction(
          userId,
          storyId,
          { ...input, requestKey: 'new-frame', reuseSelected: false },
          { ownerType: 'user', ownerId: userId }
        )
      ).rejects.toThrow('another location plate');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('reassesses completed receipts without recreating candidates or touching media charges', async () => {
    const run = await start(1000, plans.slice(0, 1));
    const snapshot = (await getProductionSnapshot(db, userId, storyId))!;
    const review = snapshot.steps.find(
      (step) => step.stage === 'frame_review'
    )!;
    const ledger = {
      [`${review.id}:primary`]: {
        stepId: review.id,
        status: 'complete',
        phase: 'primary',
        model: 'review-model',
        sourceHash: 'source',
        reservedUsd: 0.2,
        startedAt: Date.now(),
        receipt: { costUsd: 0.001, report: {} },
      },
    };
    await db
      .update(s.directorProductionRun)
      .set({
        status: 'paused',
        settings: { ...(run.settings as object), reviewCalls: ledger },
      })
      .where(eq(s.directorProductionRun.id, run.id));
    await db
      .update(s.directorProductionStep)
      .set({ status: 'failed', error: 'Old classification' })
      .where(eq(s.directorProductionStep.id, review.id));
    await expect(
      controlProduction(db, 'foreign-user', run.id, 'reassess')
    ).rejects.toThrow('not found');
    const updated = await controlProduction(db, userId, run.id, 'reassess');
    expect(updated.status).toBe('running');
    expect((updated.settings as any).reviewCalls).toEqual(ledger);
    expect((updated.settings as any).reviewDispatchEpoch).toBe(1);
    const after = (await getProductionSnapshot(db, userId, storyId))!;
    expect(after.steps).toHaveLength(snapshot.steps.length);
    expect(after.steps.find((step) => step.id === review.id)?.status).toBe(
      'ready'
    );
    expect(after.steps.find((step) => step.id === review.id)?.candidateNo).toBe(
      1
    );
    expect(await db.select().from(s.job)).toHaveLength(0);
    const uncertain = {
      ...ledger[`${review.id}:primary`],
      status: 'unknown',
      receipt: undefined,
      error: 'Saved response could not be parsed',
    };
    await db
      .update(s.directorProductionRun)
      .set({
        status: 'paused',
        settings: {
          ...(updated.settings as object),
          reviewCalls: { [`${review.id}:primary`]: uncertain },
        },
      })
      .where(eq(s.directorProductionRun.id, run.id));
    await db
      .update(s.directorProductionStep)
      .set({ status: 'failed' })
      .where(eq(s.directorProductionStep.id, review.id));
    const receiptOnly = await controlProduction(
      db,
      userId,
      run.id,
      'recover_receipts'
    );
    expect(receiptOnly.status).toBe('paused');
    expect(receiptOnly.generation).toBe(updated.generation);
    expect((receiptOnly.settings as any).reviewDispatchEpoch).toBe(2);
    const keptPaused = (await getProductionSnapshot(db, userId, storyId))!;
    expect(keptPaused.steps.find((step) => step.id === review.id)?.status).toBe(
      'failed'
    );
    expect(await db.select().from(s.job)).toHaveLength(0);
    const recovering = await controlProduction(db, userId, run.id, 'reassess');
    expect(recovering.status).toBe('running');
    expect((recovering.settings as any).reviewDispatchEpoch).toBe(3);
    expect(
      (recovering.settings as any).reviewCalls[`${review.id}:primary`].status
    ).toBe('unknown');
    expect(await db.select().from(s.job)).toHaveLength(0);
    await db
      .update(s.directorProductionRun)
      .set({ status: 'paused' })
      .where(eq(s.directorProductionRun.id, run.id));
    await db
      .update(s.directorProductionStep)
      .set({ status: 'failed' })
      .where(eq(s.directorProductionStep.id, review.id));
    await db
      .update(s.directorShot)
      .set({ currentSpecRevisionId: 'changed' })
      .where(eq(s.directorShot.id, plans[0].shotId));
    await expect(
      controlProduction(db, userId, run.id, 'reassess')
    ).rejects.toThrow('unchanged review steps');
  });

  it('runs the real model-form and frozen-spec compiler through frame selection to a video job', async () => {
    const plan = plans[0];
    await db
      .update(s.directorShotSpecRevision)
      .set({
        spec: {
          schemaVersion: 1,
          cast: [],
          location: null,
          props: [],
          camera: { framing: 'wide', angle: 'eye level', movement: 'still' },
          action: 'A quiet room',
          targetDurationMs: 5000,
          aspectRatio: '16:9',
          continuity: { mode: 'independent' },
        },
      })
      .where(eq(s.directorShotSpecRevision.id, plan.revisionId));
    const run = await startDirectorProduction(
      userId,
      storyId,
      {
        requestKey: 'real-form-test',
        shotIds: [plan.shotId],
        imageModelSlug: 'gemini-3-pro-image',
        videoModelSlug: 'seedance-1.5-pro',
        resolution: '720p',
        budgetLimit: 3000,
      },
      { ownerType: 'user', ownerId: userId }
    );
    const realPorts = { ...ports, compileVideo: compileProductionVideo };
    await pumpProductionRun(db, run.id, 0, realPorts);
    const [frame] = await frames(run.id);
    expect(frame.jobId).toBeTruthy();
    await complete(frame.jobId!);
    await pumpProductionRun(db, run.id, 1, realPorts);
    const review = (await getProductionSnapshot(
      db,
      userId,
      storyId
    ))!.steps.find((step) => step.stage === 'frame_review')!;
    const selected = await controlProduction(
      db,
      userId,
      run.id,
      'select',
      review.id
    );
    await pumpProductionRun(db, run.id, selected.generation, realPorts);
    const [video] = await db
      .select()
      .from(s.job)
      .where(eq(s.job.capability, 'video.i2v'));
    expect(video).toBeDefined();
    expect(video.canonicalModelId).toBe('seedance-1.5-pro');
    const input = JSON.parse(video.input);
    expect(input.imageUrl).toBe(review.resultUrl);
    expect(input.duration).toBe(5);
    expect(input.toolParams.directorShotSpecRevisionId).toBe(plan.revisionId);
    await complete(video.id, 'video/mp4');
    await pumpProductionRun(db, run.id, selected.generation + 1, realPorts);
    const videoReview = (await getProductionSnapshot(
      db,
      userId,
      storyId
    ))!.steps.find((step) => step.stage === 'video_review')!;
    expect(videoReview.status).toBe('waiting_review');
    const approved = await controlProduction(
      db,
      userId,
      run.id,
      'select',
      videoReview.id
    );
    await pumpProductionRun(db, run.id, approved.generation, realPorts);
    expect((await getProductionSnapshot(db, userId, storyId))!.run.status).toBe(
      'succeeded'
    );
    expect(await db.select().from(s.job)).toHaveLength(2);
    expect(
      (await db.select().from(s.creditReservation)).every(
        (row) => row.state === 'CAPTURED'
      )
    ).toBe(true);
  });

  it('collects workspace paid output after cancellation without waking any dependent step', async () => {
    const orgId = testId('org');
    await db.insert(s.credit).values({
      id: testId('team-grant'),
      userId,
      ownerType: 'organization',
      ownerId: orgId,
      transactionNo: testId('txn'),
      transactionType: 'grant',
      status: 'active',
      credits: 1000,
      remainingCredits: 1000,
    });
    const run = await start(1000, plans.slice(0, 1), {
      ownerType: 'organization',
      ownerId: orgId,
    });
    await pumpProductionRun(db, run.id, 0, ports);
    const [frame] = await frames(run.id);
    await controlProduction(db, userId, run.id, 'cancel');
    await complete(frame.jobId!);
    await reconcileProductions(db, ports);
    const snapshot = (await getProductionSnapshot(db, userId, storyId))!;
    expect(snapshot.run.status).toBe('cancelled');
    expect(snapshot.steps.find((step) => step.id === frame.id)?.status).toBe(
      'succeeded'
    );
    expect(snapshot.steps.find((step) => step.stage === 'video')?.status).toBe(
      'cancelled'
    );
    expect(await db.select().from(s.directorShotVersion)).toHaveLength(1);
    expect(await db.select().from(s.job)).toHaveLength(1);
    const [version] = await db.select().from(s.directorShotVersion);
    expect(version.userId).toBe(userId);
    expect(version.shotSpecRevisionId).toBe(plans[0].revisionId);
    const [shot] = await db
      .select()
      .from(s.directorShot)
      .where(eq(s.directorShot.id, plans[0].shotId));
    expect(shot.activeVersionId).toBeNull();
    const [hold] = await db.select().from(s.creditReservation);
    expect(hold).toMatchObject({
      ownerType: 'organization',
      ownerId: orgId,
      state: 'CAPTURED',
    });
    expect(snapshot.run.committedCredits).toBe(195);
    await reconcileProductions(db, ports);
    expect(await db.select().from(s.directorShotVersion)).toHaveLength(1);
    expect(await db.select().from(s.job)).toHaveLength(1);
  });
});
