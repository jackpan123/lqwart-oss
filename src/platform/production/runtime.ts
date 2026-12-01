import { acceptJob, type KernelDb } from '@/platform/kernel/accept';
import { requestHash } from '@/platform/kernel/ids';
import { TERMINAL_STATES } from '@/platform/kernel/state';
import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNull,
  lte,
  notInArray,
  or,
  sql,
} from 'drizzle-orm';

import * as s from '@/config/db/schema.postgres';
import { reviewSpend } from '@/shared/contracts/director-auto-review';
import { PRODUCTION_CREDITS_REQUIRED } from '@/shared/contracts/director-credit-resume';
import { dialoguePerformanceKey } from '@/shared/contracts/director-dialogue';
import {
  PRODUCTION_ACTIVE,
  type ProductionOutput,
  type ProductionSnapshot,
  type ProductionStart,
  type ProductionSubject,
} from '@/shared/contracts/director-production-run';
import { getUuid } from '@/shared/lib/hash';

import { hasSpendableProductionCredits } from './credit-resume';
import type { ReviewSettings } from './review-ledger';

export { PRODUCTION_CREDITS_REQUIRED } from '@/shared/contracts/director-credit-resume';

type Run = typeof s.directorProductionRun.$inferSelect;
type Step = typeof s.directorProductionStep.$inferSelect;
export interface FrozenGeneration {
  tool: string;
  canonicalModelId: string;
  capability: string;
  input: Record<string, unknown>;
  deadlineMs?: number;
}
export interface ProductionShotPlan {
  shotId: string;
  revisionId: string;
  frame:
    | FrozenGeneration
    | { deferredFrame: { modelSlug: string; input: Record<string, unknown> } };
  video: Record<string, unknown>;
  reuse?: { versionId: string; url: string; type: 'image' | 'video' };
  reuseFrame?: { versionId: string; url: string };
}
export interface ProductionAdditionalStepPlan {
  key: string;
  stage: string;
  subject: ProductionSubject;
  shotId: string | null;
  shotSpecRevisionId: string | null;
  input: Record<string, unknown>;
  dependencies: string[];
  reuseAudio?: Extract<ProductionOutput, { type: 'audio' }>;
}
export interface ProductionPorts {
  compileFrame?(run: Run, step: Step): Promise<FrozenGeneration>;
  compileVideo(
    run: Run,
    step: Step,
    source: { id: string; url: string }
  ): Promise<FrozenGeneration>;
  enqueue(
    result: Extract<
      Awaited<ReturnType<typeof acceptJob>>,
      { outcome: 'accepted' }
    >
  ): Promise<unknown>;
  wake(runId: string, generation: number, at: number): Promise<unknown>;
  assetUrl(key: string): string | null;
  compileMedia?(
    run: Run,
    step: Step,
    parents: Step[]
  ): Promise<FrozenGeneration | null>;
  executeFree?(
    run: Run,
    step: Step,
    parents: Step[]
  ): Promise<{
    status: 'ready' | 'succeeded' | 'waiting_review' | 'failed';
    output?: ProductionOutput;
    error?: string;
  }>;
}
export class ProductionError extends Error {}
export class ProductionCreditsRequired extends ProductionError {
  constructor() {
    super(PRODUCTION_CREDITS_REQUIRED);
  }
}
/**
 * Reject a paid lip-sync result that cannot retain the requested native 768
 * short edge. This runs when the result lands, before it is accepted as a
 * 768p shot; an export-only failure would be too late. Non-768 runs are
 * unchanged, and an unknown dimension is a failure (never an implicit pass).
 */
export function lipsyncNative768Issue(
  settings: unknown,
  metadata: unknown
): string | null {
  const resolution = String(
    (settings as { resolution?: unknown } | null)?.resolution ?? ''
  )
    .trim()
    .toLowerCase();
  if (resolution !== '768p') return null;
  const record =
    metadata && typeof metadata === 'object'
      ? (metadata as Record<string, unknown>)
      : {};
  const width = Number(record.width);
  const height = Number(record.height);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0)
    return 'The lip-sync result has no verified native dimensions for the 768p target. It was not accepted as 768p; regenerate at a supported tier or fix the provider output.';
  if (Math.min(width, height) < 768)
    return `The lip-sync result is ${width}×${height}, below the 768p short edge. It was not accepted as 768p; choose 720p or lower, or fix the provider output.`;
  return null;
}

const active = (run: Run) =>
  (PRODUCTION_ACTIVE as readonly string[]).includes(run.status);
const terminalJob = ['FAILED', 'EXPIRED', 'CANCELED'];
const LEASE_MS = 120_000;

async function event(tx: any, runId: string, kind: string, payload: unknown) {
  const [run] = await tx
    .update(s.directorProductionRun)
    .set({
      lastSeq: sql`${s.directorProductionRun.lastSeq} + 1`,
      updatedAt: new Date(),
    })
    .where(eq(s.directorProductionRun.id, runId))
    .returning({ seq: s.directorProductionRun.lastSeq });
  await tx
    .insert(s.directorProductionEvent)
    .values({ runId, seq: run.seq, kind, payload });
}
async function lockStory(tx: any, storyId: string, userId: string) {
  const [story] = await tx
    .select({ id: s.directorStory.id })
    .from(s.directorStory)
    .where(
      and(
        eq(s.directorStory.id, storyId),
        eq(s.directorStory.userId, userId),
        isNull(s.directorStory.deletedAt)
      )
    )
    .for('update');
  if (!story) throw new ProductionError('Story not found.');
}
async function ownedRun(tx: any, runId: string, userId: string): Promise<Run> {
  const [run] = await tx
    .select()
    .from(s.directorProductionRun)
    .where(
      and(
        eq(s.directorProductionRun.id, runId),
        eq(s.directorProductionRun.userId, userId)
      )
    )
    .for('update');
  if (!run) throw new ProductionError('Production not found.');
  return run;
}
async function currentRevision(
  tx: any,
  run: Run,
  step: Step
): Promise<boolean> {
  if (step.subjectType === 'story') return true;
  if (
    step.subjectType === 'dialogue_line' ||
    step.stage === 'lipsync' ||
    step.stage === 'lipsync_review'
  ) {
    const [document] = await tx
      .select({ lines: s.directorDialogueDocument.lines })
      .from(s.directorDialogueDocument)
      .where(
        and(
          eq(s.directorDialogueDocument.storyId, run.storyId),
          eq(s.directorDialogueDocument.userId, run.userId)
        )
      );
    const input = step.input as { lineId?: string; lineRevisionId?: string };
    const line = (
      (document?.lines ?? []) as Array<{
        id: string;
        revisionId: string;
        audioRevisionId: string;
        entityId: string;
        entityVersionId: string;
        shotId: string;
        offsetMs: number;
        lipsync: boolean;
      }>
    ).find(
      (line) =>
        line.id ===
        (step.subjectType === 'dialogue_line' ? step.subjectId : input.lineId)
    );
    if (!line) return false;
    const [binding] = await tx
      .select({ id: s.creativeEntityVersion.id })
      .from(s.creativeEntityVersion)
      .innerJoin(
        s.directorStoryEntity,
        and(
          eq(s.directorStoryEntity.entityId, s.creativeEntityVersion.entityId),
          eq(s.directorStoryEntity.storyId, run.storyId),
          eq(s.directorStoryEntity.userId, run.userId)
        )
      )
      .innerJoin(
        s.directorShot,
        and(
          eq(s.directorShot.id, line.shotId),
          eq(s.directorShot.userId, run.userId),
          eq(s.directorShot.storyId, run.storyId),
          isNull(s.directorShot.deletedAt)
        )
      )
      .where(
        and(
          eq(s.creativeEntityVersion.id, line.entityVersionId),
          eq(s.creativeEntityVersion.entityId, line.entityId),
          eq(s.creativeEntityVersion.userId, run.userId)
        )
      );
    if (!binding) return false;
    if (step.subjectType === 'dialogue_line')
      return (
        (['dialogue', 'dialogue_review'].includes(step.stage)
          ? line.audioRevisionId
          : line.revisionId) === step.subjectRevision
      );
    if (dialoguePerformanceKey(line) !== input.lineRevisionId) return false;
  }
  if (!step.shotId || !step.shotSpecRevisionId) return false;
  const [row] = await tx
    .select({ id: s.directorShot.id })
    .from(s.directorShot)
    .where(
      and(
        eq(s.directorShot.id, step.shotId),
        eq(s.directorShot.userId, run.userId),
        eq(s.directorShot.storyId, run.storyId),
        isNull(s.directorShot.deletedAt),
        sql`current_spec_revision_id = ${step.shotSpecRevisionId}`
      )
    )
    .for('update');
  return !!row;
}
async function spend(tx: any, runId: string): Promise<number> {
  const [row] = await tx
    .select({
      total: sql<number>`coalesce(sum(${s.creditReservation.credits}), 0)`,
    })
    .from(s.directorProductionStep)
    .innerJoin(s.job, eq(s.job.id, s.directorProductionStep.jobId))
    .innerJoin(
      s.creditReservation,
      eq(s.creditReservation.id, s.job.reservationId)
    )
    .where(
      and(
        eq(s.directorProductionStep.runId, runId),
        inArray(s.creditReservation.state, ['HELD', 'CAPTURED'])
      )
    );
  return Number(row.total);
}

/** Resolve ambiguous start retries before reading mutable model/spec inputs. */
export async function findProductionRequest(
  db: KernelDb,
  userId: string,
  storyId: string,
  input: ProductionStart,
  owner: { ownerType: 'user' | 'organization'; ownerId: string }
) {
  const [existing] = await db
    .select()
    .from(s.directorProductionRun)
    .where(
      and(
        eq(s.directorProductionRun.userId, userId),
        eq(s.directorProductionRun.storyId, storyId),
        eq(s.directorProductionRun.requestKey, input.requestKey)
      )
    );
  if (
    existing &&
    existing.requestHash !== (await productionRequestHash(input, owner))
  )
    throw new ProductionError(
      'This request key was already used for a different plan.'
    );
  return existing ?? null;
}

function productionRequestHash(
  input: ProductionStart,
  owner: { ownerType: 'user' | 'organization'; ownerId: string }
) {
  return requestHash({
    input,
    owner: { ownerType: owner.ownerType, ownerId: owner.ownerId },
  });
}

/** No provider calls. A story lock serializes start with legacy admission. */
export async function createProductionRun(
  db: KernelDb,
  userId: string,
  storyId: string,
  input: ProductionStart,
  plans: ProductionShotPlan[],
  owner: { ownerType: 'user' | 'organization'; ownerId: string } = {
    ownerType: 'user',
    ownerId: userId,
  },
  additionalSteps: ProductionAdditionalStepPlan[] = []
) {
  const hash = await productionRequestHash(input, owner);
  return db.transaction(async (tx) => {
    await lockStory(tx, storyId, userId);
    const existing = await findProductionRequest(
      tx as KernelDb,
      userId,
      storyId,
      input,
      owner
    );
    if (existing) return existing;
    const [other] = await tx
      .select({ id: s.directorProductionRun.id })
      .from(s.directorProductionRun)
      .where(
        and(
          eq(s.directorProductionRun.storyId, storyId),
          inArray(s.directorProductionRun.status, [...PRODUCTION_ACTIVE])
        )
      );
    if (other)
      throw new ProductionError(
        'A production is already active for this story.'
      );
    const [session] = await tx
      .select({ id: s.directorAgentSession.id })
      .from(s.directorAgentSession)
      .where(
        and(
          eq(s.directorAgentSession.storyId, storyId),
          sql`greatest(coalesce((${s.directorAgentSession.scratchpad}->>'turnStartedAt')::bigint,0),coalesce((${s.directorAgentSession.scratchpad}->>'turnHeartbeatAt')::bigint,0)) > ${Date.now() - 240000}`
        )
      );
    if (session)
      throw new ProductionError(
        'Stop the current director turn before starting production.'
      );
    const [liveJob] = await tx
      .select({ id: s.job.id })
      .from(s.job)
      .where(
        and(
          eq(s.job.createdByUserId, userId),
          sql`${s.job.input}::jsonb->'toolParams'->>'directorStoryId' = ${storyId}`,
          notInArray(s.job.state, [...TERMINAL_STATES])
        )
      )
      .limit(1);
    if (liveJob)
      throw new ProductionError(
        'Wait for the current media job before starting production.'
      );
    if (plans.length !== new Set(input.shotIds).size)
      throw new ProductionError(
        'Every selected shot needs a saved specification.'
      );
    const id = `pr_${getUuid()}`;
    const [run] = await tx
      .insert(s.directorProductionRun)
      .values({
        id,
        userId,
        storyId,
        billingOwnerType: owner.ownerType,
        billingOwnerId: owner.ownerId,
        requestKey: input.requestKey,
        requestHash: hash,
        settings: input,
        budgetLimit: input.budgetLimit ?? 100000,
        nextWakeAt: new Date(),
      })
      .returning();
    const keyedSteps = new Map<string, string>();
    for (const plan of plans) {
      const stages = [
        'frame',
        'frame_review',
        'video',
        'video_review',
      ] as const;
      const ids = stages.map(() => `ps_${getUuid()}`);
      for (let i = 0; i < stages.length; i++) {
        keyedSteps.set(`${plan.shotId}:${stages[i]}`, ids[i]);
        const frozen =
          stages[i] === 'frame'
            ? plan.frame
            : stages[i] === 'video'
              ? plan.video
              : {};
        const step = {
          id: ids[i],
          runId: id,
          shotId: plan.shotId,
          shotSpecRevisionId: plan.revisionId,
          subjectType: 'shot',
          subjectId: plan.shotId,
          subjectRevision: plan.revisionId,
          stage: stages[i],
          status:
            plan.reuse && (plan.reuse.type === 'video' || i < 2)
              ? 'succeeded'
              : i === 0
                ? 'ready'
                : 'pending',
          ...(plan.reuse &&
          ((plan.reuse.type === 'video' && i >= 2) ||
            (plan.reuse.type === 'image' && i < 2))
            ? {
                resultVersionId: plan.reuse.versionId,
                output: {
                  type: 'shot_version',
                  versionId: plan.reuse.versionId,
                  url: plan.reuse.url,
                },
              }
            : {}),
          ...(plan.reuse?.type === 'video' && i < 2 && plan.reuseFrame
            ? {
                resultVersionId: plan.reuseFrame.versionId,
                output: {
                  type: 'shot_version',
                  versionId: plan.reuseFrame.versionId,
                  url: plan.reuseFrame.url,
                },
              }
            : {}),
          input: frozen,
          inputHash: await requestHash(frozen),
        };
        if (!(await currentRevision(tx, run, step as Step)))
          throw new ProductionError(
            'A shot specification changed. Reload the plan.'
          );
        await tx.insert(s.directorProductionStep).values(step);
        if (i)
          await tx.insert(s.directorProductionDependency).values({
            upstreamId: ids[i - 1],
            downstreamId: ids[i],
            outputSlot: i === 2 ? 'starting_frame' : 'candidate',
          });
      }
    }
    for (const plan of additionalSteps)
      keyedSteps.set(plan.key, `ps_${getUuid()}`);
    for (const plan of additionalSteps) {
      const step = {
        id: keyedSteps.get(plan.key)!,
        runId: id,
        shotId: plan.shotId,
        shotSpecRevisionId: plan.shotSpecRevisionId,
        subjectType: plan.subject.type,
        subjectId: plan.subject.id,
        subjectRevision: plan.subject.revision,
        stage: plan.stage,
        status: plan.reuseAudio
          ? 'succeeded'
          : plan.dependencies.length
            ? 'pending'
            : 'ready',
        ...(plan.reuseAudio ? { output: plan.reuseAudio } : {}),
        input: plan.input,
        inputHash: await requestHash(plan.input),
      };
      if (!(await currentRevision(tx, run, step as Step)))
        throw new ProductionError(
          'A production input changed. Reload the plan.'
        );
      if (plan.reuseAudio) {
        if (plan.stage !== 'dialogue')
          throw new ProductionError(
            'Only a dialogue step may reuse a recording'
          );
        const [source] = await tx
          .select({ asset: s.mediaAsset, job: s.job })
          .from(s.mediaAsset)
          .innerJoin(s.job, eq(s.job.id, s.mediaAsset.jobId))
          .where(
            and(
              eq(s.mediaAsset.id, plan.reuseAudio.assetId),
              eq(s.mediaAsset.jobId, plan.reuseAudio.jobId),
              eq(s.mediaAsset.ownerId, run.billingOwnerId),
              eq(s.mediaAsset.ownerType, run.billingOwnerType),
              eq(s.mediaAsset.state, 'STORED'),
              eq(s.job.createdByUserId, userId),
              eq(s.job.state, 'SUCCEEDED')
            )
          );
        const sourceInput =
          typeof source?.job.input === 'string'
            ? JSON.parse(source.job.input)
            : source?.job.input;
        if (
          !source ||
          !source.asset.contentType.startsWith('audio/') ||
          source.asset.durationMs !== plan.reuseAudio.durationMs ||
          sourceInput?.toolParams?.directorDialogueRevisionId !==
            plan.subject.revision ||
          sourceInput?.toolParams?.directorDialogueLineId !== plan.subject.id ||
          sourceInput?.toolParams?.directorStoryId !== storyId
        )
          throw new ProductionError(
            'Reusable audio does not match the frozen dialogue'
          );
      }
      await tx.insert(s.directorProductionStep).values(step);
    }
    for (const plan of additionalSteps) {
      for (const key of plan.dependencies) {
        const upstreamId = keyedSteps.get(key);
        if (!upstreamId)
          throw new ProductionError('Invalid production dependency.');
        await tx.insert(s.directorProductionDependency).values({
          upstreamId,
          downstreamId: keyedSteps.get(plan.key)!,
          outputSlot: key,
        });
      }
    }
    await event(tx, id, 'started', { shotIds: input.shotIds });
    return run;
  });
}

export async function getProductionSnapshot(
  db: KernelDb,
  userId: string,
  storyId: string,
  after = 0
): Promise<ProductionSnapshot | null> {
  const [run] = await db
    .select()
    .from(s.directorProductionRun)
    .where(
      and(
        eq(s.directorProductionRun.userId, userId),
        eq(s.directorProductionRun.storyId, storyId)
      )
    )
    .orderBy(desc(s.directorProductionRun.createdAt))
    .limit(1);
  if (!run) return null;
  const steps = await db
    .select({
      id: s.directorProductionStep.id,
      shotId: s.directorProductionStep.shotId,
      subjectType: s.directorProductionStep.subjectType,
      subjectId: s.directorProductionStep.subjectId,
      subjectRevision: s.directorProductionStep.subjectRevision,
      output: s.directorProductionStep.output,
      stage: s.directorProductionStep.stage,
      status: s.directorProductionStep.status,
      candidateNo: s.directorProductionStep.candidateNo,
      jobId: s.directorProductionStep.jobId,
      resultVersionId: s.directorProductionStep.resultVersionId,
      resultUrl: s.directorShotVersion.resourceUrl,
      error: s.directorProductionStep.error,
    })
    .from(s.directorProductionStep)
    .leftJoin(
      s.directorShotVersion,
      eq(s.directorShotVersion.id, s.directorProductionStep.resultVersionId)
    )
    .where(eq(s.directorProductionStep.runId, run.id))
    .orderBy(
      asc(s.directorProductionStep.createdAt),
      asc(s.directorProductionStep.id)
    );
  // Older review-only retries were inserted directly as ready, skipping the
  // pending-stage source copy. Resolve their immutable dependency for display;
  // do not guess from the shot's currently selected or latest candidate.
  const missingSourceReviews = steps.filter(
    (step) =>
      !step.resultVersionId &&
      ['frame_review', 'video_review', 'lipsync_review'].includes(step.stage)
  );
  if (missingSourceReviews.length) {
    const edges = await db
      .select()
      .from(s.directorProductionDependency)
      .where(
        inArray(
          s.directorProductionDependency.downstreamId,
          missingSourceReviews.map((step) => step.id)
        )
      );
    const byId = new Map(steps.map((step) => [step.id, step]));
    for (const review of missingSourceReviews) {
      const source = edges
        .filter((edge) => edge.downstreamId === review.id)
        .map((edge) => byId.get(edge.upstreamId))
        .find(
          (parent) =>
            parent?.resultVersionId &&
            ['frame', 'video', 'lipsync'].includes(parent.stage)
        );
      if (source) {
        review.resultVersionId = source.resultVersionId;
        review.resultUrl = source.resultUrl;
        review.output ??= source.output;
      }
    }
  }
  const events = await db
    .select({
      seq: s.directorProductionEvent.seq,
      kind: s.directorProductionEvent.kind,
      payload: s.directorProductionEvent.payload,
    })
    .from(s.directorProductionEvent)
    .where(
      and(
        eq(s.directorProductionEvent.runId, run.id),
        gt(s.directorProductionEvent.seq, after)
      )
    )
    .orderBy(asc(s.directorProductionEvent.seq))
    .limit(500);
  return {
    run: {
      id: run.id,
      status: run.status,
      budgetLimit: run.budgetLimit,
      fundingMode:
        (run.settings as ProductionStart).budgetLimit == null
          ? 'balance'
          : 'capped',
      awaitingCredits:
        run.status === 'paused' && run.error === PRODUCTION_CREDITS_REQUIRED,
      committedCredits: await spend(db, run.id),
      error: run.error,
      lastSeq: run.lastSeq,
      ...((run.settings as ReviewSettings).autoReview
        ? {
            autoReworksPerStage: (run.settings as ReviewSettings).autoReview!
              .maxReworksPerStage,
            reviewBudgetUsd: (run.settings as ReviewSettings).autoReview!
              .budgetUsd,
            reviewCommittedUsd: reviewSpend(
              (run.settings as ReviewSettings).reviewCalls ?? {}
            ),
          }
        : {}),
    },
    steps: steps.map(
      ({ subjectType, subjectId, subjectRevision, output, ...step }) => ({
        ...step,
        subject: {
          type: subjectType as ProductionSubject['type'],
          id: subjectId,
          revision: subjectRevision,
        },
        output: output as ProductionOutput | null,
        resultUrl:
          step.resultUrl ?? (output as { url?: string } | null)?.url ?? null,
      })
    ),
    events,
  };
}

/** This is the only paid entrance for a production step. Nested kernel transaction
 * is a savepoint: the outer budget failure rolls back job, hold, attempt and link. */
export async function acceptProductionStep(
  db: KernelDb,
  runId: string,
  userId: string,
  stepId: string,
  generation: number,
  frozen: FrozenGeneration
) {
  const [hint] = await db
    .select()
    .from(s.directorProductionRun)
    .where(eq(s.directorProductionRun.id, runId));
  if (!hint) throw new ProductionError('Production not found.');
  return db.transaction(async (tx) => {
    await lockStory(tx, hint.storyId, userId);
    const run = await ownedRun(tx, runId, userId);
    if (
      run.generation !== generation ||
      run.status !== 'running' ||
      run.cancelRequestedAt ||
      !run.leaseUntil ||
      run.leaseUntil.getTime() <= Date.now()
    )
      return null;
    const [step] = await tx
      .select()
      .from(s.directorProductionStep)
      .where(
        and(
          eq(s.directorProductionStep.id, stepId),
          eq(s.directorProductionStep.runId, runId)
        )
      )
      .for('update');
    if (!step || step.status !== 'ready') return null;
    if (!(await currentRevision(tx, run, step)))
      throw new ProductionError(
        'The shot specification changed. Cancel this run and start the revised plan.'
      );
    const input = {
      ...frozen.input,
      toolParams: {
        ...((frozen.input.toolParams ?? {}) as Record<string, unknown>),
        directorStoryId: run.storyId,
        ...(step.stage !== 'dialogue' && step.shotId
          ? {
              directorShotId: step.shotId,
              directorShotSpecRevisionId: step.shotSpecRevisionId,
            }
          : {}),
        ...(step.stage === 'dialogue'
          ? {
              directorDialogueLineId: step.subjectId,
              directorDialogueRevisionId: step.subjectRevision,
            }
          : {}),
        directorProductionRunId: run.id,
        directorProductionStepId: step.id,
      },
    };
    const inputHash = await requestHash(input);
    const key = `production:${run.id}:${step.subjectType}:${step.subjectId}:${step.subjectRevision}:${step.stage}:${step.candidateNo}:${inputHash}`;
    const result = await acceptJob(
      tx as KernelDb,
      {
        ownerType:
          run.billingOwnerType === 'organization' ? 'organization' : 'user',
        ownerId: run.billingOwnerId,
        createdByUserId: userId,
        idempotencyKey: key,
        canonicalModelId: frozen.canonicalModelId,
        capability: frozen.capability,
        input,
        tool: frozen.tool,
        deadlineMs: frozen.deadlineMs,
      },
      {},
      { productionStepId: step.id }
    );
    if (result.outcome === 'insufficient_credits')
      throw new ProductionCreditsRequired();
    if (result.outcome !== 'accepted' && result.outcome !== 'duplicate')
      throw new ProductionError(
        `Generation was not accepted: ${result.outcome}. No new media charge was made.`
      );
    await tx
      .update(s.directorProductionStep)
      .set({
        jobId: result.job.id,
        status: 'waiting_external',
        input: { ...(step.input as Record<string, unknown>), ...frozen, input },
        inputHash,
        error: null,
      })
      .where(eq(s.directorProductionStep.id, step.id));
    const committed = await spend(tx, run.id);
    if (
      (run.settings as ProductionStart).budgetLimit != null &&
      committed > run.budgetLimit
    )
      throw new ProductionError(
        'This step exceeds the production budget. Cancel and start a plan with a sufficient budget; existing results remain saved.'
      );
    await tx
      .update(s.directorProductionRun)
      .set({ committedCredits: committed })
      .where(eq(s.directorProductionRun.id, run.id));
    await event(tx, run.id, 'job_accepted', {
      stepId: step.id,
      jobId: result.job.id,
    });
    return result;
  });
}

/** Fenced state reconciliation; result history survives cancellation/revision. */
async function reconcileSteps(
  db: KernelDb,
  runId: string,
  userId: string,
  storyId: string,
  generation: number,
  ports: ProductionPorts
) {
  return db.transaction(async (tx) => {
    await lockStory(tx, storyId, userId);
    const run = await ownedRun(tx, runId, userId);
    if (
      run.generation !== generation ||
      !['running', 'paused', 'cancelled', 'stale'].includes(run.status)
    )
      return;
    const steps = await tx
      .select()
      .from(s.directorProductionStep)
      .where(eq(s.directorProductionStep.runId, run.id));
    for (const step of steps.filter(
      (step) => step.status === 'waiting_external' && step.jobId
    )) {
      const [job] = await tx
        .select()
        .from(s.job)
        .where(eq(s.job.id, step.jobId!));
      if (!job) continue;
      if (
        job.createdByUserId !== userId ||
        job.ownerId !== run.billingOwnerId ||
        job.ownerType !== run.billingOwnerType
      )
        throw new ProductionError(
          'The step job does not belong to this production.'
        );
      if (terminalJob.includes(job.state)) {
        await tx
          .update(s.directorProductionStep)
          .set({
            status: 'failed',
            error: job.errorMessage ?? job.errorCode ?? job.state,
          })
          .where(eq(s.directorProductionStep.id, step.id));
        await event(tx, run.id, 'step_failed', {
          stepId: step.id,
          jobId: job.id,
        });
        continue;
      }
      if (job.state !== 'SUCCEEDED') continue;
      const [asset] = await tx
        .select()
        .from(s.mediaAsset)
        .where(
          and(
            eq(s.mediaAsset.jobId, job.id),
            eq(s.mediaAsset.ownerId, run.billingOwnerId),
            eq(s.mediaAsset.ownerType, run.billingOwnerType),
            eq(s.mediaAsset.state, 'STORED')
          )
        )
        .orderBy(asc(s.mediaAsset.createdAt))
        .limit(1);
      const url = asset && ports.assetUrl(asset.r2Key);
      if (!asset || !url) continue;
      const valid = await currentRevision(tx, run, step);
      if (step.stage === 'dialogue') {
        if (!asset.contentType.startsWith('audio/'))
          throw new ProductionError(
            'The dialogue provider returned an unexpected media type.'
          );
        const output: ProductionOutput = {
          type: 'audio',
          assetId: asset.id,
          jobId: job.id,
          url,
          durationMs: asset.durationMs,
        };
        await tx
          .update(s.directorProductionStep)
          .set({ status: valid ? 'succeeded' : 'stale', output })
          .where(eq(s.directorProductionStep.id, step.id));
        await event(tx, run.id, valid ? 'audio_ready' : 'step_stale', {
          stepId: step.id,
          output,
        });
        continue;
      }
      if (
        !step.shotId ||
        !step.shotSpecRevisionId ||
        !['frame', 'video', 'lipsync'].includes(step.stage)
      )
        throw new ProductionError('Invalid visual production step.');
      const type = step.stage === 'frame' ? 'image' : 'video';
      if (!asset.contentType.startsWith(`${type}/`))
        throw new ProductionError(
          'The provider returned an unexpected media type.'
        );
      const versionId = `pv_${getUuid()}`;
      const expectedMetadata = {
        width: asset.width,
        height: asset.height,
        duration: asset.durationMs ? asset.durationMs / 1000 : undefined,
        directorShotSpecRevisionId: step.shotSpecRevisionId,
        directorProductionRunId: run.id,
        ...(step.stage === 'lipsync'
          ? {
              dialogueAudioTrack: 'vo',
              directorDialogueLineId: (step.input as { lineId?: string })
                .lineId,
              directorDialoguePerformanceKey: (
                step.input as { lineRevisionId?: string }
              ).lineRevisionId,
              directorDialogueAudioRevisionId: (
                step.input as { audioRevisionId?: string }
              ).audioRevisionId,
              directorDialogueAudioAssetId: (
                (step.input as FrozenGeneration).input?.toolParams as Record<
                  string,
                  unknown
                >
              )?.directorDialogueAudioAssetId,
              directorSourceVersionId: (
                (step.input as FrozenGeneration).input?.toolParams as Record<
                  string,
                  unknown
                >
              )?.directorSourceVersionId,
            }
          : {}),
      };
      await tx
        .insert(s.directorShotVersion)
        .values({
          id: versionId,
          userId,
          storyId: run.storyId,
          shotId: step.shotId,
          shotSpecRevisionId: step.shotSpecRevisionId,
          type,
          source: 'generated',
          resourceUrl: url,
          jobId: job.id,
          resourceMetadata: expectedMetadata,
        })
        .onConflictDoNothing();
      // A concurrent legacy collector can land the same job before the new
      // frontend is deployed. Recover only a missing lineage from this frozen
      // step; never replace a different revision or a foreign version.
      await tx
        .update(s.directorShotVersion)
        .set({ shotSpecRevisionId: step.shotSpecRevisionId })
        .where(
          and(
            eq(s.directorShotVersion.jobId, job.id),
            eq(s.directorShotVersion.userId, userId),
            eq(s.directorShotVersion.storyId, run.storyId),
            eq(s.directorShotVersion.shotId, step.shotId),
            isNull(s.directorShotVersion.shotSpecRevisionId)
          )
        );
      const [version] = await tx
        .select({
          id: s.directorShotVersion.id,
          metadata: s.directorShotVersion.resourceMetadata,
        })
        .from(s.directorShotVersion)
        .where(
          and(
            eq(s.directorShotVersion.jobId, job.id),
            eq(s.directorShotVersion.userId, userId),
            eq(s.directorShotVersion.storyId, run.storyId),
            eq(s.directorShotVersion.shotId, step.shotId),
            eq(
              s.directorShotVersion.shotSpecRevisionId,
              step.shotSpecRevisionId
            )
          )
        )
        .for('update');
      if (!version)
        throw new ProductionError(
          'A landed result has conflicting ownership or shot lineage.'
        );
      if (step.stage === 'lipsync') {
        const nativeIssue = lipsyncNative768Issue(run.settings, version.metadata);
        if (nativeIssue) {
          await tx
            .update(s.directorProductionStep)
            .set({
              status: 'failed',
              resultVersionId: version.id,
              error: nativeIssue,
            })
            .where(eq(s.directorProductionStep.id, step.id));
          await event(tx, run.id, 'step_failed', {
            stepId: step.id,
            versionId: version.id,
            error: nativeIssue,
          });
          continue;
        }
      }
      if (step.stage === 'lipsync') {
        // The legacy collector may have inserted the same owned job with the
        // correct ShotSpec but without its dialogue lineage. Fill missing keys
        // from the frozen step; conflicting evidence must never be overwritten.
        const metadata = (version.metadata ?? {}) as Record<string, unknown>;
        const recovered = { ...metadata };
        for (const [key, value] of Object.entries(expectedMetadata)) {
          if (
            value === undefined ||
            value === null ||
            (!key.startsWith('director') && key !== 'dialogueAudioTrack')
          )
            continue;
          if (metadata[key] != null && metadata[key] !== value)
            throw new ProductionError(
              'A landed lip-sync result has conflicting dialogue lineage.'
            );
          recovered[key] = value;
        }
        await tx
          .update(s.directorShotVersion)
          .set({ resourceMetadata: recovered })
          .where(eq(s.directorShotVersion.id, version.id));
      }
      await tx
        .update(s.directorProductionStep)
        .set({
          status: valid ? 'succeeded' : 'stale',
          resultVersionId: version.id,
          output: { type: 'shot_version', versionId: version.id, url },
        })
        .where(eq(s.directorProductionStep.id, step.id));
      await event(tx, run.id, valid ? 'candidate_ready' : 'step_stale', {
        stepId: step.id,
        versionId: version.id,
      });
    }
    if (run.status !== 'running') {
      await tx
        .update(s.directorProductionRun)
        .set({ committedCredits: await spend(tx, run.id) })
        .where(eq(s.directorProductionRun.id, run.id));
      return;
    }
    const updated = await tx
      .select()
      .from(s.directorProductionStep)
      .where(eq(s.directorProductionStep.runId, run.id));
    // Automatic productions can finish unrelated branches while one shot needs
    // repair. Failed/stale parents below still block every dependent step.
    if (
      !(run.settings as ProductionStart).autoReview &&
      updated.some((step) => ['failed', 'stale'].includes(step.status))
    ) {
      const error =
        'A shot failed or changed. Review its result; cancel to start a revised plan.';
      await tx
        .update(s.directorProductionRun)
        .set({
          status: 'paused',
          error,
          committedCredits: await spend(tx, run.id),
        })
        .where(eq(s.directorProductionRun.id, run.id));
      await event(tx, run.id, 'paused', { message: error });
      return;
    }
    const byId = new Map(updated.map((step) => [step.id, step]));
    const edges = await tx
      .select()
      .from(s.directorProductionDependency)
      .where(
        inArray(
          s.directorProductionDependency.downstreamId,
          updated.map((step) => step.id)
        )
      );
    for (const step of updated.filter((step) => step.status === 'pending')) {
      const parents = edges
        .filter((edge) => edge.downstreamId === step.id)
        .map((edge) => byId.get(edge.upstreamId)!);
      if (
        !parents.length ||
        !parents.every((parent) => parent.status === 'succeeded')
      )
        continue;
      const review = [
        'frame_review',
        'video_review',
        'lipsync_review',
      ].includes(step.stage);
      await tx
        .update(s.directorProductionStep)
        .set({
          status:
            review && !(run.settings as ProductionStart).autoReview
              ? 'waiting_review'
              : 'ready',
          ...(review
            ? {
                resultVersionId: parents[0].resultVersionId,
                output: parents[0].output,
              }
            : {}),
        })
        .where(eq(s.directorProductionStep.id, step.id));
      await event(tx, run.id, review ? 'review_required' : 'step_ready', {
        stepId: step.id,
      });
    }
    await tx
      .update(s.directorProductionRun)
      .set({ committedCredits: await spend(tx, run.id) })
      .where(eq(s.directorProductionRun.id, run.id));
  });
}

export async function pumpProductionRun(
  db: KernelDb,
  runId: string,
  expectedGeneration: number,
  ports: ProductionPorts
) {
  const now = new Date();
  const [run] = await db
    .update(s.directorProductionRun)
    .set({
      generation: sql`${s.directorProductionRun.generation}+1`,
      leaseUntil: new Date(now.getTime() + LEASE_MS),
    })
    .where(
      and(
        eq(s.directorProductionRun.id, runId),
        eq(s.directorProductionRun.generation, expectedGeneration),
        eq(s.directorProductionRun.status, 'running'),
        isNull(s.directorProductionRun.cancelRequestedAt),
        or(
          isNull(s.directorProductionRun.leaseUntil),
          lte(s.directorProductionRun.leaseUntil, now)
        )
      )
    )
    .returning();
  if (!run) return { absorbed: true };
  try {
    await reconcileSteps(
      db,
      runId,
      run.userId,
      run.storyId,
      run.generation,
      ports
    );
    const ready = await db
      .select()
      .from(s.directorProductionStep)
      .where(
        and(
          eq(s.directorProductionStep.runId, runId),
          eq(s.directorProductionStep.status, 'ready'),
          ...((run.settings as ProductionStart).autoReview
            ? [
                sql`(${s.directorProductionStep.stage} <> 'video' OR NOT EXISTS (SELECT 1 FROM director_production_step audio_review WHERE audio_review.run_id=${runId} AND audio_review.shot_id=${s.directorProductionStep.shotId} AND audio_review.stage='dialogue_review' AND audio_review.status NOT IN ('succeeded','superseded')))`,
              ]
            : [])
        )
      )
      .orderBy(
        sql`CASE WHEN ${s.directorProductionStep.stage} IN ('dialogue','dialogue_review') THEN 0 ELSE 1 END`,
        asc(s.directorProductionStep.createdAt)
      )
      .limit(4);
    for (const step of ready) {
      const parents = await db
        .select({ step: s.directorProductionStep })
        .from(s.directorProductionDependency)
        .innerJoin(
          s.directorProductionStep,
          eq(
            s.directorProductionStep.id,
            s.directorProductionDependency.upstreamId
          )
        )
        .where(eq(s.directorProductionDependency.downstreamId, step.id));
      if (
        [
          'frame_review',
          'video_review',
          'dialogue_review',
          'lipsync_review',
          'schedule',
          'dialogue_placement',
          'composition',
          'preview',
          'quality_review',
          'final_export',
        ].includes(step.stage)
      ) {
        if (!ports.executeFree)
          throw new ProductionError(
            'This production stage is not available on the current executor.'
          );
        const outcome = await ports.executeFree(
          run,
          step,
          parents.map((row) => row.step)
        );
        await db.transaction(async (tx) => {
          await lockStory(tx, run.storyId, run.userId);
          const current = await ownedRun(tx, run.id, run.userId);
          if (
            current.generation !== run.generation ||
            current.status !== 'running' ||
            !current.leaseUntil ||
            current.leaseUntil.getTime() <= Date.now()
          )
            return;
          if (!(await currentRevision(tx, current, step)))
            throw new ProductionError(
              'A production input changed before this step finished. Review the revised plan.'
            );
          await tx
            .update(s.directorProductionStep)
            .set({
              status: outcome.status,
              error: outcome.error ?? null,
              ...(outcome.output ? { output: outcome.output } : {}),
            })
            .where(
              and(
                eq(s.directorProductionStep.id, step.id),
                eq(s.directorProductionStep.status, 'ready')
              )
            );
          if (outcome.status !== 'ready')
            await event(
              tx,
              run.id,
              outcome.status === 'waiting_review'
                ? 'review_required'
                : outcome.status === 'failed'
                  ? 'step_failed'
                  : 'step_completed',
              { stepId: step.id, output: outcome.output, error: outcome.error }
            );
        });
        continue;
      }
      let frozen = step.input as unknown as FrozenGeneration;
      if (step.stage === 'frame' && 'deferredFrame' in (step.input as object)) {
        if (!ports.compileFrame)
          throw new ProductionError('Frame rework compilation is unavailable.');
        frozen = await ports.compileFrame(run, step);
      }
      if (step.stage === 'lipsync') {
        if (!ports.compileMedia)
          throw new ProductionError(
            'Lip-sync production is not available on the current executor.'
          );
        const compiled = await ports.compileMedia(
          run,
          step,
          parents.map((row) => row.step)
        );
        // Free compatibility preparation may require another render-task wake.
        if (!compiled) continue;
        frozen = compiled;
      }
      if (step.stage === 'video') {
        const [parent] = await db
          .select({
            id: s.directorShotVersion.id,
            url: s.directorShotVersion.resourceUrl,
          })
          .from(s.directorProductionDependency)
          .innerJoin(
            s.directorProductionStep,
            eq(
              s.directorProductionStep.id,
              s.directorProductionDependency.upstreamId
            )
          )
          .innerJoin(
            s.directorShotVersion,
            eq(
              s.directorShotVersion.id,
              s.directorProductionStep.resultVersionId
            )
          )
          .where(eq(s.directorProductionDependency.downstreamId, step.id));
        if (!parent)
          throw new ProductionError('The selected starting frame is missing.');
        frozen = await ports.compileVideo(run, step, parent);
      }
      const result = await acceptProductionStep(
        db,
        runId,
        run.userId,
        step.id,
        run.generation,
        frozen
      );
      if (result?.outcome === 'accepted') await ports.enqueue(result);
    }
    // Free stages finish inside this pump. Promote their children before deciding
    // whether the run needs a wake or actual human input.
    await reconcileSteps(
      db,
      runId,
      run.userId,
      run.storyId,
      run.generation,
      ports
    );
  } catch (error) {
    // Infrastructure faults retry via the durable wake; deterministic plan/credit
    // errors wait for an explicit decision without a paid LLM polling loop.
    if (error instanceof ProductionError)
      await db.transaction(async (tx) => {
        const current = await ownedRun(tx, runId, run.userId);
        if (
          current.generation !== run.generation ||
          current.status !== 'running'
        )
          return;
        await tx
          .update(s.directorProductionRun)
          .set({ status: 'paused', error: error.message })
          .where(eq(s.directorProductionRun.id, runId));
        await event(tx, runId, 'paused', { message: error.message });
      });
    else console.error('[production] pump will recover', error);
  }
  const next = await db.transaction(async (tx) => {
    const current = await ownedRun(tx, runId, run.userId);
    if (current.generation !== run.generation || !active(current)) return null;
    const steps = await tx
      .select({
        status: s.directorProductionStep.status,
        error: s.directorProductionStep.error,
        stage: s.directorProductionStep.stage,
        shotId: s.directorProductionStep.shotId,
      })
      .from(s.directorProductionStep)
      .where(eq(s.directorProductionStep.runId, runId));
    const busy = steps.some(
      (step) =>
        step.status === 'waiting_external' ||
        (step.status === 'ready' &&
          (!(current.settings as ProductionStart).autoReview ||
            step.stage !== 'video' ||
            !steps.some(
              (review) =>
                review.stage === 'dialogue_review' &&
                review.shotId === step.shotId &&
                !['succeeded', 'superseded'].includes(review.status)
            )))
    );
    const failed = steps.some((step) =>
      ['failed', 'stale'].includes(step.status)
    );
    // Preserve explicit/global pauses. Otherwise an automatic run pauses for a
    // failed branch only after all independent ready/in-flight work drains.
    const status =
      current.status === 'paused'
        ? 'paused'
        : failed && (!(current.settings as ProductionStart).autoReview || !busy)
          ? 'paused'
          : steps.every((step) =>
                ['succeeded', 'superseded'].includes(step.status)
              )
            ? 'succeeded'
            : busy
              ? 'running'
              : 'waiting_review';
    const at = status === 'running' ? new Date(Date.now() + 15_000) : null;
    await tx
      .update(s.directorProductionRun)
      .set({
        status,
        leaseUntil: null,
        nextWakeAt: at,
        ...(failed && current.error !== PRODUCTION_CREDITS_REQUIRED
          ? {
              error:
                steps.find(
                  (step) =>
                    ['failed', 'stale'].includes(step.status) && step.error
                )?.error ??
                'A production step failed or changed. Review its result and choose the affected rework scope.',
            }
          : {}),
      })
      .where(eq(s.directorProductionRun.id, runId));
    if (status !== current.status) await event(tx, runId, status, {});
    return at;
  });
  if (next)
    await ports
      .wake(runId, run.generation, next.getTime())
      .catch(() => undefined);
  return { absorbed: false };
}

export async function controlProduction(
  db: KernelDb,
  userId: string,
  runId: string,
  action:
    | 'cancel'
    | 'resume'
    | 'select'
    | 'reassess'
    | 'recover_receipts'
    | 'pause_reworks',
  stepId?: string
) {
  const [hint] = await db
    .select()
    .from(s.directorProductionRun)
    .where(
      and(
        eq(s.directorProductionRun.id, runId),
        eq(s.directorProductionRun.userId, userId)
      )
    );
  if (!hint) throw new ProductionError('Production not found.');
  return db.transaction(async (tx) => {
    await lockStory(tx, hint.storyId, userId);
    const run = await ownedRun(tx, runId, userId);
    if (!active(run)) return run;
    if (action === 'pause_reworks') {
      const settings = run.settings as ReviewSettings;
      if (!settings.autoReview || settings.autoReview.maxReworksPerStage === 0)
        return run;
      const [updated] = await tx
        .update(s.directorProductionRun)
        .set({
          settings: {
            ...settings,
            autoReview: { ...settings.autoReview, maxReworksPerStage: 0 },
          },
        })
        .where(eq(s.directorProductionRun.id, runId))
        .returning();
      await event(tx, runId, 'automatic_reworks_paused', {});
      return updated;
    }
    if (action === 'recover_receipts') {
      if (run.status !== 'paused')
        throw new ProductionError(
          'Pause production before recovering saved receipts only.'
        );
      const settings = run.settings as ReviewSettings;
      if (
        !Object.values(settings.reviewCalls ?? {}).some(
          (call) => call.status === 'unknown' && !call.recoveryUnavailableAt
        )
      )
        throw new ProductionError(
          'There are no unresolved saved responses to recover.'
        );
      const [updated] = await tx
        .update(s.directorProductionRun)
        .set({
          settings: {
            ...settings,
            reviewDispatchEpoch: (settings.reviewDispatchEpoch ?? 0) + 1,
          },
        })
        .where(eq(s.directorProductionRun.id, runId))
        .returning();
      await event(tx, runId, 'saved_receipt_recovery_requested', {
        paidWorkResumed: false,
      });
      return updated;
    }
    if (action === 'reassess') {
      if (run.status !== 'paused')
        throw new ProductionError('Only a paused review can be reassessed.');
      const failed = await tx
        .select()
        .from(s.directorProductionStep)
        .where(
          and(
            eq(s.directorProductionStep.runId, runId),
            inArray(s.directorProductionStep.status, ['failed', 'stale'])
          )
        );
      if (!failed.length)
        throw new ProductionError('There are no failed reviews to reassess.');
      for (const step of failed) {
        const call = (run.settings as ReviewSettings).reviewCalls?.[
          `${step.id}:primary`
        ];
        if (
          step.status !== 'failed' ||
          ![
            'frame_review',
            'video_review',
            'dialogue_review',
            'lipsync_review',
            'quality_review',
          ].includes(step.stage) ||
          !(
            (call?.status === 'complete' && call.receipt) ||
            (call?.status === 'unknown' && call.sourceHash)
          ) ||
          call.stepId !== step.id ||
          !(await currentRevision(tx, run, step))
        )
          throw new ProductionError(
            'Only unchanged review steps with recorded model calls can be reassessed. Recovery reads the saved provider response only; missing or invalid evidence stays blocked without another model request.'
          );
      }
      await tx
        .update(s.directorProductionStep)
        .set({ status: 'ready', error: null })
        .where(
          inArray(
            s.directorProductionStep.id,
            failed.map((step) => step.id)
          )
        );
      await event(tx, runId, 'review_reassessment_requested', {
        stepIds: failed.map((step) => step.id),
      });
    }
    if (action === 'resume') {
      if (run.status !== 'paused')
        throw new ProductionError(
          'Only a paused production can resume. Review pending candidates to continue.'
        );
      const [failed] = await tx
        .select({ id: s.directorProductionStep.id })
        .from(s.directorProductionStep)
        .where(
          and(
            eq(s.directorProductionStep.runId, runId),
            inArray(s.directorProductionStep.status, ['failed', 'stale'])
          )
        )
        .limit(1);
      if (failed)
        throw new ProductionError(
          'A failed or changed shot needs a revised plan. Cancel this run before creating a new candidate.'
        );
    }
    if (action === 'cancel') {
      await tx
        .update(s.directorProductionStep)
        .set({ status: 'cancelled' })
        .where(
          and(
            eq(s.directorProductionStep.runId, runId),
            inArray(s.directorProductionStep.status, [
              'pending',
              'ready',
              'waiting_review',
            ])
          )
        );
      await event(tx, runId, 'cancelled', {});
      const [updated] = await tx
        .update(s.directorProductionRun)
        .set({
          status: 'cancelled',
          cancelRequestedAt: new Date(),
          generation: run.generation + 1,
          leaseUntil: null,
          nextWakeAt: null,
        })
        .where(eq(s.directorProductionRun.id, runId))
        .returning();
      return updated;
    }
    if (action === 'select') {
      const [step] = await tx
        .select()
        .from(s.directorProductionStep)
        .where(
          and(
            eq(s.directorProductionStep.id, stepId ?? ''),
            eq(s.directorProductionStep.runId, runId)
          )
        );
      if (
        !step ||
        !['frame_review', 'video_review', 'lipsync_review'].includes(
          step.stage
        ) ||
        !step.resultVersionId ||
        !step.shotId ||
        !step.shotSpecRevisionId
      )
        throw new ProductionError('Review candidate not found.');
      if (step.status === 'succeeded') return run;
      if (
        step.status !== 'waiting_review' ||
        !(await currentRevision(tx, run, step))
      )
        throw new ProductionError(
          'The candidate no longer matches the current shot specification.'
        );
      const [version] = await tx
        .select({ id: s.directorShotVersion.id })
        .from(s.directorShotVersion)
        .where(
          and(
            eq(s.directorShotVersion.id, step.resultVersionId),
            eq(s.directorShotVersion.userId, userId),
            eq(s.directorShotVersion.storyId, run.storyId),
            eq(s.directorShotVersion.shotId, step.shotId),
            eq(
              s.directorShotVersion.shotSpecRevisionId,
              step.shotSpecRevisionId
            ),
            isNull(s.directorShotVersion.deletedAt)
          )
        );
      if (!version)
        throw new ProductionError(
          'The selected version is unavailable for this shot.'
        );
      await tx
        .update(s.directorShot)
        .set({ activeVersionId: step.resultVersionId })
        .where(
          and(
            eq(s.directorShot.id, step.shotId),
            eq(s.directorShot.userId, userId)
          )
        );
      await tx
        .update(s.directorProductionStep)
        .set({ status: 'succeeded' })
        .where(eq(s.directorProductionStep.id, step.id));
      await event(tx, runId, 'candidate_selected', {
        stepId: step.id,
        versionId: step.resultVersionId,
      });
    }
    // Selecting a candidate is allowed while paused, but only an explicit
    // resume may remove that pause. A different failed step must not be
    // bypassed by selecting an otherwise valid review candidate.
    const remainsPaused = action === 'select' && run.status === 'paused';
    const [updated] = await tx
      .update(s.directorProductionRun)
      .set({
        status: remainsPaused ? 'paused' : 'running',
        error: remainsPaused ? run.error : null,
        generation: run.generation + 1,
        leaseUntil: null,
        nextWakeAt: remainsPaused ? null : new Date(),
        ...(run.status === 'paused' && !remainsPaused
          ? {
              settings: {
                ...(run.settings as ReviewSettings),
                reviewDispatchEpoch:
                  ((run.settings as ReviewSettings).reviewDispatchEpoch ?? 0) +
                  1,
              },
            }
          : {}),
      })
      .where(eq(s.directorProductionRun.id, runId))
      .returning();
    return updated;
  });
}

export async function resumeCreditFundedProductions(db: KernelDb) {
  const candidates = await db
    .select()
    .from(s.directorProductionRun)
    .where(
      and(
        eq(s.directorProductionRun.status, 'paused'),
        eq(s.directorProductionRun.error, PRODUCTION_CREDITS_REQUIRED),
        isNull(s.directorProductionRun.cancelRequestedAt),
        or(
          isNull(s.directorProductionRun.leaseUntil),
          lte(s.directorProductionRun.leaseUntil, new Date())
        )
      )
    )
    .limit(20);
  for (const candidate of candidates) {
    if (
      !(await hasSpendableProductionCredits(
        db,
        candidate.billingOwnerType,
        candidate.billingOwnerId
      ))
    )
      continue;
    await db.transaction(async (tx) => {
      await lockStory(tx, candidate.storyId, candidate.userId);
      const run = await ownedRun(tx, candidate.id, candidate.userId);
      if (
        run.status !== 'paused' ||
        run.error !== PRODUCTION_CREDITS_REQUIRED ||
        run.cancelRequestedAt ||
        (run.leaseUntil && run.leaseUntil > new Date())
      )
        return;
      const [failed] = await tx
        .select({ id: s.directorProductionStep.id })
        .from(s.directorProductionStep)
        .where(
          and(
            eq(s.directorProductionStep.runId, run.id),
            inArray(s.directorProductionStep.status, ['failed', 'stale'])
          )
        )
        .limit(1);
      if (failed) return;
      await tx
        .update(s.directorProductionRun)
        .set({
          status: 'running',
          error: null,
          generation: run.generation + 1,
          leaseUntil: null,
          nextWakeAt: new Date(),
        })
        .where(eq(s.directorProductionRun.id, run.id));
      await event(tx, run.id, 'credits_available', {});
    });
  }
}

export async function reconcileProductions(
  db: KernelDb,
  ports: ProductionPorts
) {
  await resumeCreditFundedProductions(db);
  const rows = await db
    .select({
      id: s.directorProductionRun.id,
      generation: s.directorProductionRun.generation,
    })
    .from(s.directorProductionRun)
    .where(
      and(
        eq(s.directorProductionRun.status, 'running'),
        lte(s.directorProductionRun.nextWakeAt, new Date()),
        or(
          isNull(s.directorProductionRun.leaseUntil),
          lte(s.directorProductionRun.leaseUntil, new Date())
        )
      )
    )
    .limit(10);
  for (const row of rows)
    await pumpProductionRun(db, row.id, row.generation, ports);
  // Cancellation/pausing prevents new work, but already accepted jobs still
  // settle and become history even if no browser is opened again.
  const collecting = await db
    .select()
    .from(s.directorProductionRun)
    .where(
      and(
        inArray(s.directorProductionRun.status, [
          'cancelled',
          'paused',
          'stale',
        ]),
        sql`exists(select 1 from director_production_step step where step.run_id=${s.directorProductionRun.id} and step.status='waiting_external')`
      )
    )
    .limit(10);
  for (const run of collecting)
    await reconcileSteps(
      db,
      run.id,
      run.userId,
      run.storyId,
      run.generation,
      ports
    );
  return { scanned: rows.length, collected: collecting.length };
}
