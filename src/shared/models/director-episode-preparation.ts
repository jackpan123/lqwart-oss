import 'server-only';

import type { KernelDb } from '@/platform/kernel/accept';
import { requestHash } from '@/platform/kernel/ids';
import { hasSpendableProductionCredits } from '@/platform/production/credit-resume';
import {
  recastAppearanceReworkVersionSeed,
  recastAppearanceVersionSeed,
  recastCandidatePrompt,
  recastCandidateSeed,
  recastCostumeRepairPrompt,
  recastCostumeSheetPrompt,
  remainingReviewBudgetUsd,
} from '@/platform/production/recast-guards';
import {
  clearRecoveredRecastReviewFailures,
  findUnresolvedRecastReviews,
  markRecastReviewOverspend,
  recoverSavedRecastReviewReceipts,
} from '@/platform/production/recast-review-recovery';
import {
  parseRecastReviewReceipt,
  prepareRecastReview,
  RecastReviewError,
  recastReviewReceiptCostUsd,
  sendRecastReview,
} from '@/platform/production/reference-review';
import {
  PRODUCTION_CREDITS_REQUIRED,
  ProductionCreditsRequired,
  ProductionError,
} from '@/platform/production/runtime';
import { and, eq, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import { generateKeyBetween } from 'fractional-indexing';

import { db } from '@/core/db';
import * as s from '@/config/db/schema';
import { VIDEO_MODEL_DECOR } from '@/shared/blocks/image-suite/video-decor';
import { reviewSpend } from '@/shared/contracts/director-auto-review';
import { EpisodePreparationInput } from '@/shared/contracts/director-episode-preparation';
import {
  directorProductionResolutionFor,
  type DirectorProductionResolution,
} from '@/shared/contracts/director-production';
import {
  costumeReviewDefect,
  RECAST_REVIEW_MODELS,
  recastReviewAttemptNumber,
  recastReviewKey,
  recastReviewOverspent,
  recastReviewPasses,
  recastReviewSpendUsd,
  recastRunRequestKey,
  savedCostumeReworkAllowance,
  selectRecastCandidate,
  type RecastCostumeCandidate,
  type RecastProgress,
  type RecastReviewAttemptRecord,
  type RecastReviewRecord,
} from '@/shared/contracts/director-reference-recast';
import type {
  CreativeEntityVersion,
  DirectorEntityBinding,
} from '@/shared/contracts/director-shot-spec';
import { getUuid, md5 } from '@/shared/lib/hash';
import { dispatchEpisodePreparation } from '@/shared/lib/platform-client';

import {
  appendCreativeEntityReferences,
  attachDirectorSeriesAnchor,
  attachStoryEntity,
  createCreativeEntity,
  getCreativeEntity,
} from './creative-entity';
import {
  listCreativeEntityVersions,
  saveCreativeEntityVersion,
} from './creative-entity-versions';
import { ensureDirectorAgentSession } from './director-agent';
import { getDirectorDialogue, saveDirectorDialogue } from './director-dialogue';
import { submitDirectorGeneration } from './director-media-tools';
import { remainingDirectorProductionCredits } from './director-production-budget';
import { startDirectorProduction } from './director-production-run';
import {
  getDirectorShotSpec,
  saveDirectorShotSpec,
} from './director-shot-spec';
import { createTurnJobWaiter } from './director-turn-jobs';

/**
 * Episode preparation persists a production policy before the agent starts
 * the run. Derive the tier from the selected model's decoration so
 * MiniMax-H3 never keeps the old hard-coded `720p` (which H3 does not
 * support) or drifts to 2K.
 *
 * This is intentionally synchronous/decor-only: the policy write happens
 * inside an open transaction, and issuing a global `db()` catalogue query
 * there deadlocks single-connection test databases (and couples the write to
 * a second pool checkout in production).
 */
function episodeProductionResolution(
  videoModelSlug: string
): DirectorProductionResolution {
  const decor = VIDEO_MODEL_DECOR[videoModelSlug];
  return directorProductionResolutionFor(
    decor?.resolutions ?? [],
    decor?.resolutionDefault
  );
}

type Row = typeof s.directorEpisodePreparation.$inferSelect;
type Progress = {
  assets?: Record<string, { jobId: string; url?: string }>;
  entities?: Record<string, { entityId: string; versionId: string }>;
  shotIds?: Record<string, string>;
  referenceRepairs?: Record<
    string,
    {
      count: number;
      sourceUrl: string;
      history: Array<{ jobId: string; url?: string }>;
    }
  >;
  reviewRepairedReferences?: boolean;
  recast?: RecastProgress;
  recastHistory?: RecastProgress[];
};
const identity = (prefix: string, preparationId: string, key: string) =>
  `${prefix}_${md5(`${preparationId}:${key}`)}`;

/** Review US$ already consumed by earlier runs of the same episode. The caller
 * may pass an open transaction so admission checks and the spend ledger read
 * the same snapshot without a second pool checkout. */
async function priorRunsReviewSpendUsd(
  userId: string,
  storyId: string,
  database: any = db()
) {
  const runs = await database
    .select({ settings: s.directorProductionRun.settings })
    .from(s.directorProductionRun)
    .where(
      and(
        eq(s.directorProductionRun.userId, userId),
        eq(s.directorProductionRun.storyId, storyId)
      )
    );
  return runs.reduce(
    (total: number, run: { settings: unknown }) =>
      total +
      reviewSpend(
        (run.settings as { reviewCalls?: Record<string, never> } | null)
          ?.reviewCalls ?? {}
      ),
    0
  );
}

/** The normal executor reconciler also resumes reference preparation after a
 * top-up. Do not touch cancellations, review failures, caps or frozen models. */
export async function resumeEpisodePreparationsWithCredits(database: KernelDb) {
  const eligible = and(
    eq(s.directorEpisodePreparation.state, 'failed'),
    eq(s.directorEpisodePreparation.error, PRODUCTION_CREDITS_REQUIRED),
    isNull(s.directorEpisodePreparation.runId),
    or(
      isNull(s.directorEpisodePreparation.leaseUntil),
      lte(s.directorEpisodePreparation.leaseUntil, new Date())
    )
  );
  const rows = await database
    .select()
    .from(s.directorEpisodePreparation)
    .where(eligible)
    .limit(20);
  for (const row of rows) {
    if (!(await hasSpendableProductionCredits(database, 'user', row.userId)))
      continue;
    await database
      .update(s.directorEpisodePreparation)
      .set({
        state: 'preparing',
        error: null,
        leaseUntil: null,
        leaseToken: null,
      })
      .where(and(eligible, eq(s.directorEpisodePreparation.id, row.id)));
  }
}

export async function getEpisodePreparation(userId: string, storyId: string) {
  const [row] = await db()
    .select()
    .from(s.directorEpisodePreparation)
    .where(
      and(
        eq(s.directorEpisodePreparation.userId, userId),
        eq(s.directorEpisodePreparation.storyId, storyId)
      )
    );
  return row ?? null;
}

/** Replace one rejected preparation reference without resetting funding or IDs. */
export async function repairEpisodeReference(
  userId: string,
  storyId: string,
  input: {
    expectedHash: string;
    entityKey: string;
    appearanceKey: string;
    prompt: string;
  }
) {
  if (!input.prompt?.trim() || input.prompt.length > 4000)
    throw new ProductionError(
      'Describe the reference correction (up to 4,000 characters).'
    );
  const row = await db().transaction(async (tx: any) => {
    await tx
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
    const [current] = await tx
      .select()
      .from(s.directorEpisodePreparation)
      .where(
        and(
          eq(s.directorEpisodePreparation.storyId, storyId),
          eq(s.directorEpisodePreparation.userId, userId)
        )
      )
      .for('update');
    if (
      !current ||
      current.state !== 'failed' ||
      current.runId ||
      current.inputHash !== input.expectedHash ||
      (current.leaseUntil && current.leaseUntil.getTime() > Date.now())
    )
      throw new ProductionError(
        'Reload the paused preparation before correcting a reference.'
      );
    const [started] = await tx
      .select({ id: s.directorProductionRun.id })
      .from(s.directorProductionRun)
      .where(
        and(
          eq(s.directorProductionRun.storyId, storyId),
          eq(s.directorProductionRun.requestKey, `episode:${current.id}`)
        )
      );
    if (started)
      throw new ProductionError(
        'The episode already started; use production rework.'
      );
    const manifest = EpisodePreparationInput.parse(current.manifest);
    const entity = manifest.entities.find((e) => e.key === input.entityKey);
    const appearance = entity?.appearances.find(
      (a) => a.key === input.appearanceKey
    );
    const progress = structuredClone(current.progress ?? {}) as Progress;
    if (progress.recast && !progress.recast.completedAt)
      throw new ProductionError(
        'Finish or restart the character recast before correcting one reference.'
      );
    const key = `${input.entityKey}:${input.appearanceKey}`;
    const previous = progress.assets?.[key];
    if (!appearance?.prompt || !previous?.url)
      throw new ProductionError('Choose a completed generated reference.');
    if (appearance.prompt.trim() === input.prompt.trim())
      throw new ProductionError(
        'Describe the correction before requesting a new reference candidate.'
      );
    progress.referenceRepairs ??= {};
    const prior = progress.referenceRepairs[key];
    const count = (prior?.count ?? 0) + 1;
    if (count > manifest.production.autoReview.maxReworksPerStage)
      throw new ProductionError(
        'The approved reference rework limit has been reached.'
      );
    progress.referenceRepairs[key] = {
      count,
      sourceUrl: previous.url,
      history: [...(prior?.history ?? []), previous],
    };
    delete progress.assets![key];
    delete progress.entities?.[input.entityKey];
    progress.reviewRepairedReferences = true;
    appearance.prompt = input.prompt.trim();
    const [saved] = await tx
      .update(s.directorEpisodePreparation)
      .set({
        manifest,
        inputHash: await requestHash(manifest),
        progress,
        state: 'preparing',
        error: null,
        leaseToken: null,
        leaseUntil: null,
      })
      .where(eq(s.directorEpisodePreparation.id, current.id))
      .returning();
    return saved;
  });
  await dispatchEpisodePreparation(row.id);
  return row;
}

/** Owner-authorized whole-episode import. No generation in the browser request. */
export async function prepareDirectorEpisode(
  userId: string,
  storyId: string,
  raw: unknown
) {
  const manifest = EpisodePreparationInput.parse(raw);
  const hash = await requestHash(manifest);
  const session = await ensureDirectorAgentSession(userId, storyId);
  if (!session) throw new ProductionError('Episode not found.');
  const row: Row = await db().transaction(async (tx: any) => {
    const [story] = await tx
      .select()
      .from(s.directorStory)
      .where(
        and(
          eq(s.directorStory.id, storyId),
          eq(s.directorStory.userId, userId),
          isNull(s.directorStory.deletedAt)
        )
      )
      .for('update');
    if (!story) throw new ProductionError('Episode not found.');
    const [existing] = await tx
      .select()
      .from(s.directorEpisodePreparation)
      .where(eq(s.directorEpisodePreparation.storyId, storyId))
      .for('update');
    if (existing) {
      if (existing.inputHash !== hash)
        throw new ProductionError(
          'This episode already has a saved production plan. Finish or revise it explicitly before replacing its budget or identities.'
        );
      return existing;
    }
    const active = await tx
      .select({ id: s.directorProductionRun.id })
      .from(s.directorProductionRun)
      .where(
        and(
          eq(s.directorProductionRun.storyId, storyId),
          inArray(s.directorProductionRun.status, [
            'running',
            'waiting_review',
            'paused',
          ])
        )
      );
    const liveSessions = await tx
      .select({ scratchpad: s.directorAgentSession.scratchpad })
      .from(s.directorAgentSession)
      .where(
        and(
          eq(s.directorAgentSession.storyId, storyId),
          eq(s.directorAgentSession.status, 'active')
        )
      )
      .for('update');
    const lockTime = Math.max(
      0,
      ...liveSessions.flatMap(
        (item: { scratchpad: Record<string, unknown> | null }) => [
          Number(item.scratchpad?.turnStartedAt ?? 0),
          Number(item.scratchpad?.turnHeartbeatAt ?? 0),
        ]
      )
    );
    if (
      active.length ||
      (lockTime > 0 && Date.now() - lockTime < 25 * 60 * 1000)
    )
      throw new ProductionError(
        'Finish the active production or director turn before importing the episode.'
      );
    const previousShots = await tx
      .select({ id: s.directorShot.id })
      .from(s.directorShot)
      .where(
        and(
          eq(s.directorShot.storyId, storyId),
          eq(s.directorShot.userId, userId),
          isNull(s.directorShot.deletedAt)
        )
      );
    if (
      previousShots.some(
        (shot: { id: string }) =>
          !manifest.shots.some((entry) => entry.shotId === shot.id)
      )
    )
      throw new ProductionError(
        'The complete plan must explicitly preserve every existing shot.'
      );
    const id = `dep_${getUuid()}`;
    const sceneIds = new Map<string, string>();
    let sceneOrder: string | null = null;
    for (const scene of manifest.scenes) {
      const sceneId = scene.sceneId ?? identity('dsc', id, scene.key);
      const [existingScene] = await tx
        .select()
        .from(s.directorScene)
        .where(
          and(
            eq(s.directorScene.id, sceneId),
            eq(s.directorScene.userId, userId),
            eq(s.directorScene.storyId, storyId),
            isNull(s.directorScene.deletedAt)
          )
        );
      if (scene.sceneId && !existingScene)
        throw new ProductionError('A reused scene is unavailable.');
      sceneOrder = generateKeyBetween(sceneOrder, null);
      if (existingScene)
        await tx
          .update(s.directorScene)
          .set({
            sortOrder: sceneOrder,
            description: scene.description,
            productionPlan: null,
            productionReview: null,
          })
          .where(eq(s.directorScene.id, sceneId));
      else
        await tx.insert(s.directorScene).values({
          id: sceneId,
          userId,
          storyId,
          sortOrder: sceneOrder,
          description: scene.description,
        });
      sceneIds.set(scene.key, sceneId);
    }
    const shotIds: Record<string, string> = {};
    const orders = new Map<string, string>();
    for (const shot of manifest.shots) {
      const shotId = shot.shotId ?? identity('dsh', id, shot.key),
        sceneId = sceneIds.get(shot.scene)!;
      const [old] = await tx
        .select()
        .from(s.directorShot)
        .where(
          and(
            eq(s.directorShot.id, shotId),
            eq(s.directorShot.userId, userId),
            eq(s.directorShot.storyId, storyId),
            isNull(s.directorShot.deletedAt)
          )
        );
      if (shot.shotId && !old)
        throw new ProductionError('A reused shot is unavailable.');
      if (
        shot.reuseSpecRevisionId &&
        old?.currentSpecRevisionId !== shot.reuseSpecRevisionId
      )
        throw new ProductionError('The approved shot specification changed.');
      const sortOrder = generateKeyBetween(orders.get(sceneId) ?? null, null);
      orders.set(sceneId, sortOrder);
      if (old)
        await tx
          .update(s.directorShot)
          .set({ sceneId, sortOrder, title: shot.title })
          .where(eq(s.directorShot.id, shotId));
      else
        await tx.insert(s.directorShot).values({
          id: shotId,
          userId,
          storyId,
          sceneId,
          sortOrder,
          title: shot.title,
        });
      shotIds[shot.key] = shotId;
    }
    const started = new Date();
    const policy = {
      videoModelSlug: manifest.production.videoModelSlug,
      resolution: episodeProductionResolution(
        manifest.production.videoModelSlug
      ),
      dialogue: true,
      subtitles: manifest.production.subtitles,
      lipSync: true,
      music: false,
      creditLimit: manifest.production.budgetLimit ?? null,
      budgetStartedAt: started.toISOString(),
    };
    await tx
      .update(s.directorAgentSession)
      .set({
        scratchpad: sql`jsonb_set(coalesce(${s.directorAgentSession.scratchpad},'{}'::jsonb),'{productionSettings}',${JSON.stringify(policy)}::jsonb)`,
      })
      .where(eq(s.directorAgentSession.id, session.id));
    const [saved] = await tx
      .insert(s.directorEpisodePreparation)
      .values({
        id,
        userId,
        storyId,
        inputHash: hash,
        manifest,
        progress: { shotIds },
        budgetStartedAt: started,
      })
      .returning();
    return saved;
  });
  if (row.state === 'preparing') await dispatchEpisodePreparation(row.id);
  return row;
}

/** One bounded server tick. Cloud Tasks retries pending work; stable job keys survive crashes. */
export async function advanceEpisodePreparation(
  id: string
): Promise<'done' | 'retry'> {
  const token = getUuid();
  const row: Row | null = await db().transaction(async (tx: any) => {
    const [current] = await tx
      .select()
      .from(s.directorEpisodePreparation)
      .where(eq(s.directorEpisodePreparation.id, id))
      .for('update');
    if (!current || current.state !== 'preparing') return null;
    if (current.leaseUntil && current.leaseUntil.getTime() > Date.now())
      return { busy: true };
    const [claimed] = await tx
      .update(s.directorEpisodePreparation)
      .set({ leaseToken: token, leaseUntil: new Date(Date.now() + 600000) })
      .where(eq(s.directorEpisodePreparation.id, id))
      .returning();
    return claimed;
  });
  if (!row) return 'done';
  if ((row as any).busy) return 'retry';
  const manifest = EpisodePreparationInput.parse(row.manifest),
    progress = (row.progress ?? {}) as Progress;
  progress.assets ??= {};
  progress.entities ??= {};
  const checkpoint = async (patch: Partial<Row> = {}) => {
    const saved = await db()
      .update(s.directorEpisodePreparation)
      .set({ progress, leaseUntil: new Date(Date.now() + 600000), ...patch })
      .where(
        and(
          eq(s.directorEpisodePreparation.id, id),
          eq(s.directorEpisodePreparation.leaseToken, token),
          eq(s.directorEpisodePreparation.state, 'preparing')
        )
      )
      .returning({ id: s.directorEpisodePreparation.id });
    if (!saved.length)
      throw new ProductionError('Episode preparation ownership changed.');
  };
  try {
    const revision = progress.recast?.revision ?? 0;
    const runKey = recastRunRequestKey(id, revision);
    const [alreadyStarted] = await db()
      .select()
      .from(s.directorProductionRun)
      .where(
        and(
          eq(s.directorProductionRun.userId, row.userId),
          eq(s.directorProductionRun.storyId, row.storyId),
          eq(s.directorProductionRun.requestKey, runKey)
        )
      );
    if (alreadyStarted) {
      await checkpoint({
        state: 'running',
        runId: alreadyStarted.id,
        error: null,
      });
      return 'done';
    }
    const waiter = createTurnJobWaiter(row.userId);
    let pending = false;

    /** One paid reference image with a stable seed. Returns null while the job
     * is still running; never resubmits after a terminal failure. */
    const generateReferenceImage = async (input: {
      assetKey: string;
      seed: string;
      referenceImageUrls: string[];
      prompt: string;
      aspectRatio: '3:4' | '16:9';
      toolParams: Record<string, unknown>;
    }): Promise<string | null> => {
      let asset = progress.assets![input.assetKey];
      if (!asset) {
        const result = await submitDirectorGeneration({
          userId: row.userId,
          storyId: row.storyId,
          tool: 'create-image',
          modelSlug: manifest.production.imageModelSlug,
          preparationId: id,
          reserveCredits: 0,
          idempotencySeed: input.seed,
          referenceImageUrls: input.referenceImageUrls,
          input: {
            prompt: input.prompt,
            aspectRatio: input.aspectRatio,
            imageCount: 1,
            autoEnhancePrompt: false,
            toolParams: {
              directorEpisodePreparationId: id,
              ...input.toolParams,
            },
          },
        });
        if (!result.ok && result.error === 'insufficient_credits')
          throw new ProductionCreditsRequired();
        if (!result.ok || !result.jobId)
          throw new ProductionError(
            result.message ?? 'Reference generation was not accepted.'
          );
        asset = progress.assets![input.assetKey] = { jobId: result.jobId };
        await checkpoint();
      }
      if (!asset.url) {
        const [result] = await waiter.peek([asset.jobId]);
        if (
          !result.terminal ||
          (result.status === 'SUCCEEDED' && !result.assets.length)
        ) {
          pending = true;
          return null;
        }
        if (result.status !== 'SUCCEEDED')
          throw new ProductionError(
            `Reference ${input.assetKey} failed (${result.error}); no automatic paid resubmission.`
          );
        asset.url = result.assets.find((a) =>
          a.contentType.startsWith('image/')
        )?.url;
        if (!asset.url)
          throw new ProductionError('Reference job returned no image.');
        await checkpoint();
      }
      return asset.url;
    };

    const recast = progress.recast;
    /** Reviews already paid for by every cast revision, including failed ones
     * whose replacements must stay inside the same US$ allowance. */
    const recastReviewSpend = () =>
      (progress.recastHistory ?? []).reduce(
        (total, revision) => total + recastReviewSpendUsd(revision.characters),
        0
      ) + recastReviewSpendUsd(recast?.characters ?? {});
    if (recast && !recast.completedAt) {
      // Whole-tick draft authorization fence. Saving a version is not a paid
      // authorization; it must stop every character/costume before any image,
      // review, receipt mutation or candidate work, not only when traversal
      // eventually reaches the drafted appearance. This is deliberately before
      // explicit target scoping so an unrelated draft cannot be bypassed.
      const pendingDrafts = Object.entries(recast.characters).flatMap(
        ([entityKey, state]) =>
          Object.entries(state.appearances ?? {})
            .filter(([, costume]) => Boolean(costume.draft))
            .map(([appearanceKey, costume]) => ({
              entityKey,
              appearanceKey,
              draft: costume.draft!,
            }))
      );
      if (pendingDrafts.length) {
        const pending = pendingDrafts[0];
        await checkpoint({
          state: 'failed',
          error: `Costume version ${pending.draft.version} for ${pending.entityKey}/${pending.appearanceKey} is saved but not started. Nothing was generated, submitted or charged; start that exact draft explicitly to generate it.`,
        });
        return 'done';
      }
      // A saved receipt is free to settle. Do this before the failedReason
      // early return so an ordinary Resume can recover a valid receipt without
      // another paid call; an unusable receipt keeps its cost and pause.
      const receiptRecovery = recoverSavedRecastReviewReceipts(recast);
      if (receiptRecovery.changed) await checkpoint();
      // Global money fence: a later character, costume or superseded cast
      // revision must not be reached through new paid work before its overspent
      // receipt is noticed. Mark every current/archived overspend and stop
      // before clearing pauses or entering any image/review work.
      const overspendBlockers = [
        recast,
        ...(progress.recastHistory ?? []),
      ].flatMap((revision) => markRecastReviewOverspend(revision));
      if (overspendBlockers.length) {
        await checkpoint({
          state: 'failed',
          error:
            'A visual review cost exceeded its validated worst-case reservation. Production stays paused for review; no further paid work was started.',
        });
        return 'done';
      }
      // An active reservation or an unknown paid outcome anywhere in the cast
      // lineage — including archived costume images and superseded revisions —
      // also fences the whole revision. Earlier entities must not start new
      // paid work before that outcome is recovered or reconciled. Receipts,
      // terminal markers and settled reports remain terminal historical
      // evidence and keep their reservations.
      const unresolvedReviews = findUnresolvedRecastReviews([
        recast,
        ...(progress.recastHistory ?? []),
      ]);
      if (unresolvedReviews.length) {
        await checkpoint({
          state: 'failed',
          error:
            'A visual review is still reserved or has an unknown paid outcome. No further paid work was started; recover or reconcile that review first.',
        });
        return 'done';
      }
      const clearedRecoveredReason = clearRecoveredRecastReviewFailures(
        recast,
        receiptRecovery.recovered
      );
      if (clearedRecoveredReason) await checkpoint();
      // At most one provider review per wake: a 240s visual review must not
      // share an invocation with another paid call, and the claim is already
      // durable before the next Cloud Tasks redelivery.
      const hasUnreviewedCandidates = () =>
        Object.values(recast.characters).some(
          (character) =>
            !character.selection &&
            character.candidates.some(
              (candidate) =>
                candidate.url &&
                (character.reviews[recastReviewKey(candidate.index, 'primary')]
                  ?.status !== 'complete' ||
                  character.reviews[
                    recastReviewKey(candidate.index, 'secondary')
                  ]?.status !== 'complete')
            )
        );
      const authorizedUsd = manifest.production.autoReview?.budgetUsd ?? null;
      const priorReviewUsd = await priorRunsReviewSpendUsd(
        row.userId,
        row.storyId
      );
      /** One persisted dual review with crash-safe receipts. Returns performed
       * only for a new paid call, so the caller can keep one call per wake. */
      const runReview = async (args: {
        reviews: Record<string, RecastReviewRecord>;
        key: string;
        phase: 'primary' | 'secondary';
        candidateUrl: string;
        referenceUrls: string[];
        styleBrief: string;
        character: {
          name: string;
          description: string;
          appearanceDescription: string;
        };
        purpose: 'casting' | 'costume';
      }): Promise<
        | { status: 'ok'; performed: boolean }
        | { status: 'blocked'; message: string; reviewKey: string }
      > => {
        const existing = args.reviews[args.key];
        // A money pause is permanent and applies to every reported cost, even
        // when the report itself is valid and even when only an archived
        // attempt overspent. An owner decision is required to move past it.
        const overspent = recastReviewOverspent;
        if (existing?.status === 'complete') {
          if (overspent(existing)) {
            existing.costExceeded = true;
            await checkpoint();
            return {
              status: 'blocked',
              reviewKey: args.key,
              message:
                'A visual review cost exceeded its validated worst-case reservation. Production stays paused for review; no further paid work was started.',
            };
          }
          return { status: 'ok', performed: false };
        }

        let attemptNumber = 1;
        let priorAttempts: RecastReviewAttemptRecord[] =
          existing?.attempts ?? [];
        if (existing) {
          // Refuse a previously authorized retry when this receipt or any
          // archived attempt exceeded its reserve.
          if (overspent(existing)) {
            existing.costExceeded = true;
            await checkpoint();
            return {
              status: 'blocked',
              reviewKey: args.key,
              message:
                'A visual review cost exceeded its validated worst-case reservation. Production stays paused for review; no further paid work was started.',
            };
          }
          if (!existing.request || !existing.receipt)
            return {
              status: 'blocked',
              reviewKey: args.key,
              message: `Visual review (${RECAST_REVIEW_MODELS[args.phase]}) finished as ${existing.status}: ${existing.error ?? 'no usable report'}. It will not be resent; start a new cast revision if the provider outcome cannot be recovered.`,
            };
          try {
            const recovered = parseRecastReviewReceipt(
              existing.request,
              existing.receipt
            );
            args.reviews[args.key] = {
              ...existing,
              status: 'complete',
              requestId: recovered.requestId,
              report: recovered.report,
              costUsd: recovered.costUsd,
              costExceeded: recovered.costExceeded,
              error: undefined,
              failureKind: undefined,
              retryAuthorizedAt: undefined,
              recoveredAt: existing.recoveredAt ?? Date.now(),
            };
            await checkpoint();
            if (recovered.costExceeded)
              return {
                status: 'blocked',
                reviewKey: args.key,
                message:
                  'A visual review cost exceeded its validated worst-case reservation. Production stays paused for review; no further paid work was started.',
              };
            return { status: 'ok', performed: false };
          } catch (error) {
            const kind =
              error instanceof RecastReviewError
                ? error.kind
                : 'provider_error';
            const detail =
              error instanceof Error ? error.message : 'unusable receipt';
            if (kind !== 'unusable_report') {
              existing.failureKind = kind;
              await checkpoint();
              return {
                status: 'blocked',
                reviewKey: args.key,
                message: `Saved visual review (${RECAST_REVIEW_MODELS[args.phase]}) could not be recovered: ${detail}. No new inference was sent; this outcome is not retried.`,
              };
            }
            // HTTP-success provider response with a real paid receipt but no
            // strict report (schema echo or invalid JSON). Keep its known cost
            // and continue only when the explicit recovery action authorized
            // exactly one corrected attempt.
            existing.costUsd =
              existing.costUsd ?? recastReviewReceiptCostUsd(existing.receipt);
            existing.failureKind = 'unusable_report';
            existing.attempt = recastReviewAttemptNumber(existing);
            if (
              existing.costUsd != null &&
              existing.costUsd > existing.reservedUsd + 1e-9
            ) {
              existing.costExceeded = true;
              await checkpoint();
              return {
                status: 'blocked',
                reviewKey: args.key,
                message:
                  'A visual review cost exceeded its validated worst-case reservation. Production stays paused for review; no further paid work was started.',
              };
            }
            await checkpoint();
            if (!existing.retryAuthorizedAt)
              return {
                status: 'blocked',
                reviewKey: args.key,
                message: `Visual review (${RECAST_REVIEW_MODELS[args.phase]}) returned an unusable provider report (schema echo or invalid JSON) and has no judgement. Use the "recover unusable visual review" action to allow one corrected attempt; no new inference was sent.`,
              };
            if (recastReviewAttemptNumber(existing) >= 2)
              return {
                status: 'blocked',
                reviewKey: args.key,
                message: `Visual review (${RECAST_REVIEW_MODELS[args.phase]}) returned a second unusable provider report after its one corrected retry. Recovery stops here; no further inference was sent and no candidate was selected.`,
              };
            // Preserve the failed paid attempt (request, raw receipt, cost and
            // error) before the single corrected attempt replaces it.
            priorAttempts = [
              ...(existing.attempts ?? []),
              {
                attempt: recastReviewAttemptNumber(existing),
                status: 'unknown',
                request: existing.request,
                receipt: existing.receipt,
                reservedUsd: existing.reservedUsd,
                costUsd: existing.costUsd,
                error: existing.error,
                failureKind: 'unusable_report',
                startedAt: existing.startedAt,
                settledAt: Date.now(),
              },
            ];
            attemptNumber = recastReviewAttemptNumber(existing) + 1;
          }
        }

        let request;
        try {
          request = await prepareRecastReview({
            phase: args.phase,
            candidateUrl: args.candidateUrl,
            referenceUrls: args.referenceUrls,
            styleBrief: args.styleBrief,
            character: args.character,
            purpose: args.purpose,
          });
        } catch (error) {
          return {
            status: 'blocked',
            reviewKey: args.key,
            message: `Visual review (${RECAST_REVIEW_MODELS[args.phase]}) could not be prepared: ${
              error instanceof Error ? error.message : 'unknown error'
            }. Nothing was charged.`,
          };
        }
        // The prior failed attempt (known cost or retained reservation) stays
        // in the cumulative spend; the next reservation is checked before any
        // request is sent.
        if (
          authorizedUsd != null &&
          priorReviewUsd + recastReviewSpend() + request.reservedUsd >
            authorizedUsd + 1e-9
        )
          return {
            status: 'blocked',
            reviewKey: args.key,
            message:
              'The inherited visual review budget is exhausted. No candidate was selected and nothing further was charged.',
          };
        const claim: RecastReviewRecord = {
          phase: args.phase,
          model: request.model,
          status: 'reserved',
          reservedUsd: request.reservedUsd,
          request,
          startedAt: Date.now(),
          attempt: attemptNumber,
          ...(priorAttempts.length ? { attempts: priorAttempts } : {}),
        };
        args.reviews[args.key] = claim;
        await checkpoint();
        let receipt;
        try {
          receipt = await sendRecastReview(request);
        } catch (error) {
          args.reviews[args.key] = {
            ...claim,
            status: 'unknown',
            failureKind: 'transport_unknown',
            error:
              error instanceof Error
                ? error.message
                : 'Visual review transport failed.',
          };
          await checkpoint();
          return {
            status: 'blocked',
            reviewKey: args.key,
            message: `Visual review (${RECAST_REVIEW_MODELS[args.phase]}) has an unknown paid outcome: ${args.reviews[args.key].error}. No retry was sent.`,
          };
        }
        args.reviews[args.key] = { ...claim, receipt };
        await checkpoint();
        let result;
        try {
          result = parseRecastReviewReceipt(request, receipt);
        } catch (error) {
          const kind =
            error instanceof RecastReviewError ? error.kind : 'provider_error';
          const costUsd = recastReviewReceiptCostUsd(receipt);
          const costExceeded =
            costUsd != null && costUsd > request.reservedUsd + 1e-9;
          args.reviews[args.key] = {
            ...claim,
            receipt,
            status: 'unknown',
            failureKind: kind,
            costUsd,
            ...(costExceeded ? { costExceeded: true } : {}),
            error:
              error instanceof Error
                ? error.message
                : 'Unusable review receipt.',
          };
          await checkpoint();
          return {
            status: 'blocked',
            reviewKey: args.key,
            message: costExceeded
              ? 'A visual review cost exceeded its validated worst-case reservation. Production stays paused for review; no further paid work was started.'
              : kind === 'unusable_report' && attemptNumber >= 2
                ? `Visual review (${RECAST_REVIEW_MODELS[args.phase]}) returned a second unusable provider report after its one corrected retry. Recovery stops here; no further inference was sent and no candidate was selected.`
                : kind === 'unusable_report'
                  ? `Visual review (${RECAST_REVIEW_MODELS[args.phase]}) returned an unusable provider report (schema echo or invalid JSON) and has no judgement. The saved receipt is kept; the explicit recovery action may allow one corrected attempt.`
                  : `Visual review (${RECAST_REVIEW_MODELS[args.phase]}) is unknown: ${args.reviews[args.key].error}. The saved receipt will be reused instead of resending inference.`,
          };
        }
        args.reviews[args.key] = {
          ...claim,
          receipt,
          status: 'complete',
          requestId: result.requestId,
          report: result.report,
          costUsd: result.costUsd,
          costExceeded: result.costExceeded,
        };
        await checkpoint();
        if (result.costExceeded)
          return {
            status: 'blocked',
            reviewKey: args.key,
            message:
              'A visual review cost exceeded its validated worst-case reservation. Production stays paused for review; no further paid work was started.',
          };
        return { status: 'ok', performed: true };
      };

      /**
       * A new repair image is only worth paying for when both mandatory fresh
       * reviews can still be reserved inside the inherited cumulative budget.
       * The quote uses the same authoritative review preparation (catalog,
       * pinned endpoint, worst-case reservation) as the real call; no price is
       * invented and no limit is expanded. An already-submitted image is
       * recovered read-only without this preflight.
       */
      const preflightCostumeReworkReviews = async (args: {
        sourceUrl: string;
        referenceUrls: string[];
        styleBrief: string;
        character: {
          name: string;
          description: string;
          appearanceDescription: string;
        };
      }): Promise<{ ok: true } | { ok: false; message: string }> => {
        if (authorizedUsd == null) return { ok: true };
        let reservedUsd = 0;
        for (const phase of ['primary', 'secondary'] as const) {
          try {
            const request = await prepareRecastReview({
              phase,
              candidateUrl: args.sourceUrl,
              referenceUrls: args.referenceUrls,
              styleBrief: args.styleBrief,
              character: args.character,
              purpose: 'costume',
            });
            reservedUsd += request.reservedUsd;
          } catch (error) {
            return {
              ok: false,
              message: `The visual review budget for a new image could not be validated: ${
                error instanceof Error ? error.message : 'unknown error'
              }. No new image was submitted; earlier candidates and costs are preserved.`,
            };
          }
        }
        if (
          priorReviewUsd + recastReviewSpend() + reservedUsd >
          authorizedUsd + 1e-9
        )
          return {
            ok: false,
            message:
              'The inherited visual review budget cannot cover the two required reviews for a new image. No new image was submitted; earlier candidates and costs are preserved.',
          };
        return { ok: true };
      };

      // An explicit appearance version authorizes exactly one look. Scope the
      // whole tick to it so a pending cast character (for example the male
      // lead) or another costume cannot be generated as a side effect.
      const explicitVersionTargets = Object.entries(recast.characters).flatMap(
        ([entityKey, state]) =>
          Object.entries(state.appearances ?? {})
            .filter(
              ([, costume]) =>
                Boolean(costume.startRequestId) &&
                (costume.version ?? 1) > 1 &&
                costume.approved !== true
            )
            .map(([appearanceKey]) => ({ entityKey, appearanceKey }))
      );
      if (explicitVersionTargets.length > 1) {
        await checkpoint({
          state: 'failed',
          error:
            'More than one explicit costume version is active. No paid work was started; resolve the saved versions before continuing.',
        });
        return 'done';
      }
      const explicitVersionTarget = explicitVersionTargets[0];

      for (const [entityKey, recastState] of Object.entries(
        recast.characters
      )) {
        if (
          explicitVersionTarget &&
          entityKey !== explicitVersionTarget.entityKey
        )
          continue;
        if (recastState.failedReason) {
          // A saved draft is never implicit authorization. Stop before any
          // pause clearing, candidate work or paid call.
          const pendingDraft = Object.values(
            recastState.appearances ?? {}
          ).find((costume) => costume.draft);
          if (pendingDraft?.draft) {
            await checkpoint({
              state: 'failed',
              error: `Costume version ${pendingDraft.draft.version} for ${entityKey} is saved but not started. The selected face, earlier attempts and all costs are kept; start this version explicitly to generate it.`,
            });
            return 'done';
          }
          // A locally authorized costume repair owns this pause. Everything
          // else keeps its original stop reason and is never auto-resumed.
          const ownsPause = Object.values(recastState.appearances ?? {}).some(
            (costume) =>
              Boolean(costume.reworkAuthorizedAt) &&
              (!costume.failedReason ||
                costume.failedReason === recastState.failedReason)
          );
          if (!ownsPause) {
            await checkpoint({
              state: 'failed',
              error: recastState.failedReason,
            });
            return 'done';
          }
          delete recastState.failedReason;
          await checkpoint();
        }
        const entity = manifest.entities.find((e) => e.key === entityKey),
          appearance =
            entity?.appearances.find(
              (a) => a.key === recastState.appearanceKey
            ) ?? entity?.appearances[0];
        if (!entity || entity.kind !== 'character' || !appearance)
          throw new ProductionError(
            'The recast character is missing from the saved plan.'
          );

        // Every secondary costume must pass two independent reviews against
        // the selected face before it may be frozen into the version.
        if (recastState.selection) {
          const selectedUrl = recastState.candidates.find(
            (candidate) =>
              candidate.index === recastState.selection!.candidateIndex
          )?.url;
          if (!selectedUrl)
            throw new ProductionError(
              'The selected recast look is missing from the revision.'
            );
          const costumes = (recastState.appearances ??= {});
          const reworkAllowance = savedCostumeReworkAllowance(row.manifest);
          for (const costume of entity.appearances) {
            if (costume.key === recastState.appearanceKey) continue;
            if (
              explicitVersionTarget &&
              costume.key !== explicitVersionTarget.appearanceKey
            )
              continue;
            const costumeState = (costumes[costume.key] ??= {
              key: costume.key,
              reviews: {},
            });
            if (costumeState.approved) continue;
            const costumeVersion = costumeState.version ?? 1;
            // A recovery version owns a new, owner-edited costume-only brief.
            // The original manifest appearance stays untouched as history.
            const activeBrief =
              costumeState.brief?.trim() || costume.description;
            const costumePrompt =
              costumeVersion > 1 ? undefined : costume.prompt;
            // A saved draft is not an authorization to spend. Every ordinary
            // resume/cron/repair path stops here until the explicit start
            // action activates this exact version.
            if (costumeState.draft) {
              await checkpoint({
                state: 'failed',
                error: `Costume version ${costumeState.draft.version} for ${entity.name} is saved but not started. The selected face, earlier attempts and all costs are kept; start this version explicitly to generate it.`,
              });
              return 'done';
            }
            if (costumeVersion > 1 && !costumeState.startRequestId) {
              await checkpoint({
                state: 'failed',
                error: `Costume version ${costumeVersion} for ${entity.name} has no explicit start authorization. No paid work was started.`,
              });
              return 'done';
            }
            if (costumeState.failedReason) {
              if (!costumeState.reworkAuthorizedAt) {
                recastState.failedReason = costumeState.failedReason;
                await checkpoint({
                  state: 'failed',
                  error: costumeState.failedReason,
                });
                return 'done';
              }
              // The durable repair authorization supersedes the saved pause;
              // its revision/hash/owner/lease fences were checked atomically.
              delete costumeState.failedReason;
              delete costumeState.failedReviewKey;
              await checkpoint();
            }
            const assetKey = `${entity.key}:${costume.key}`;
            if (costumeState.reworkAuthorizedAt) {
              const reworkIndex = costumeState.imageReworks ?? 0;
              const currentIndex = costumeState.candidateIndex ?? 0;
              const defects = costumeState.correctionChecks?.length
                ? costumeState.correctionChecks
                : costumeReviewDefect(costumeState.reviews).failedChecks;
              if (!reworkIndex || !defects.length)
                throw new ProductionError(
                  'The costume repair is missing its bounded correction; nothing was submitted.'
                );
              const existingAsset = progress.assets![assetKey];
              // Before the archive the asset still belongs to the failed old
              // image, so it is not evidence of an already-submitted repair.
              if (currentIndex < reworkIndex || !existingAsset) {
                // This wake would submit a new paid image. Quote both
                // mandatory reviews first so an unaffordable repair fails
                // before any image credits are spent.
                const sourceUrl =
                  costumeState.url ??
                  [...(costumeState.history ?? [])]
                    .reverse()
                    .find((candidate) => candidate.url)?.url;
                if (!sourceUrl) {
                  costumeState.failedReason = `Costume “${costume.key}” for ${entity.name} cannot start a new repair because the previous image is unavailable. No new image was submitted.`;
                  recastState.failedReason = costumeState.failedReason;
                  delete costumeState.reworkAuthorizedAt;
                  delete costumeState.correctionChecks;
                  costumeState.imageReworks = Math.max(0, reworkIndex - 1);
                  await checkpoint({
                    state: 'failed',
                    error: costumeState.failedReason,
                  });
                  return 'done';
                }
                const quote = await preflightCostumeReworkReviews({
                  sourceUrl,
                  referenceUrls: [
                    selectedUrl,
                    ...recastState.referenceUrls,
                  ].slice(0, 4),
                  styleBrief: recastState.styleBrief,
                  character: {
                    name: entity.name,
                    description: entity.description,
                    appearanceDescription: activeBrief,
                  },
                });
                if (!quote.ok) {
                  costumeState.failedReason = `Costume “${costume.key}” for ${entity.name} could not start a new repair. ${quote.message}`;
                  recastState.failedReason = costumeState.failedReason;
                  delete costumeState.reworkAuthorizedAt;
                  delete costumeState.correctionChecks;
                  costumeState.imageReworks = Math.max(0, reworkIndex - 1);
                  await checkpoint({
                    state: 'failed',
                    error: costumeState.failedReason,
                  });
                  return 'done';
                }
              }
              if (currentIndex < reworkIndex) {
                const archived: RecastCostumeCandidate = {
                  index: currentIndex,
                  jobId:
                    progress.assets![assetKey]?.jobId ??
                    costumeState.jobId ??
                    '',
                  ...(costumeState.url ? { url: costumeState.url } : {}),
                  reviews: structuredClone(costumeState.reviews),
                  ...(defects.length ? { defectChecks: [...defects] } : {}),
                  ...(costumeState.failedReason
                    ? { failedReason: costumeState.failedReason }
                    : {}),
                  archivedAt: Date.now(),
                };
                costumeState.history = [
                  ...(costumeState.history ?? []),
                  archived,
                ];
                // The old paid job and URL stay in history; the asset pointer
                // is replaced so the new image cannot reuse the old face/photo.
                delete progress.assets![assetKey];
                delete costumeState.jobId;
                delete costumeState.url;
                delete costumeState.error;
                delete costumeState.approved;
                delete costumeState.failedReason;
                delete costumeState.failedReviewKey;
                costumeState.reviews = {};
                costumeState.candidateIndex = reworkIndex;
                await checkpoint();
              }
              const url = await generateReferenceImage({
                assetKey,
                seed: recastAppearanceReworkVersionSeed(
                  id,
                  recast.revision,
                  entity.key,
                  costume.key,
                  costumeVersion,
                  reworkIndex
                ),
                referenceImageUrls: [selectedUrl],
                prompt: recastCostumeRepairPrompt({
                  costumePrompt,
                  appearanceDescription: activeBrief,
                  failedChecks: defects,
                }),
                aspectRatio: '3:4',
                toolParams: {
                  directorRecastAppearance: assetKey,
                  directorRecastAppearanceVersion: String(costumeVersion),
                  directorRecastAppearanceRework: String(reworkIndex),
                },
              });
              if (!url) return 'retry';
              costumeState.url = url;
              costumeState.jobId = progress.assets![assetKey]?.jobId;
              delete costumeState.reworkAuthorizedAt;
              delete costumeState.correctionChecks;
              await checkpoint();
            } else if (!costumeState.url) {
              // A recovery version is a genuinely new image. Quote both
              // mandatory reviews before spending image credits, exactly like
              // a bounded repair, so a crossed budget cannot buy an image
              // whose reviews must then be skipped.
              if (costumeVersion > 1) {
                const quote = await preflightCostumeReworkReviews({
                  sourceUrl: selectedUrl,
                  referenceUrls: [
                    selectedUrl,
                    ...recastState.referenceUrls,
                  ].slice(0, 4),
                  styleBrief: recastState.styleBrief,
                  character: {
                    name: entity.name,
                    description: entity.description,
                    appearanceDescription: activeBrief,
                  },
                });
                if (!quote.ok) {
                  costumeState.failedReason = `Costume version ${costumeVersion} for ${entity.name} could not start. ${quote.message}`;
                  recastState.failedReason = costumeState.failedReason;
                  await checkpoint({
                    state: 'failed',
                    error: costumeState.failedReason,
                  });
                  return 'done';
                }
              }
              const url = await generateReferenceImage({
                assetKey,
                seed: recastAppearanceVersionSeed(
                  id,
                  recast.revision,
                  entity.key,
                  costume.key,
                  costumeVersion
                ),
                referenceImageUrls: [selectedUrl],
                prompt: recastCostumeSheetPrompt({
                  costumePrompt,
                  appearanceDescription: activeBrief,
                }),
                aspectRatio: '3:4',
                toolParams: {
                  directorRecastAppearance: assetKey,
                  ...(costumeVersion > 1
                    ? {
                        directorRecastAppearanceVersion: String(costumeVersion),
                      }
                    : {}),
                },
              });
              if (!url) return 'retry';
              costumeState.url = url;
              costumeState.jobId = progress.assets![assetKey]?.jobId;
              costumeState.candidateIndex = costumeState.candidateIndex ?? 0;
              await checkpoint();
            }
            const url = costumeState.url!;
            for (const phase of ['primary', 'secondary'] as const) {
              const outcome = await runReview({
                reviews: costumeState.reviews,
                key: phase,
                phase,
                candidateUrl: url,
                referenceUrls: [
                  selectedUrl,
                  ...recastState.referenceUrls,
                ].slice(0, 4),
                styleBrief: recastState.styleBrief,
                character: {
                  name: entity.name,
                  description: entity.description,
                  appearanceDescription: activeBrief,
                },
                purpose: 'costume',
              });
              if (outcome.status === 'blocked') {
                costumeState.failedReason = `Costume “${costume.key}” for ${entity.name} did not pass: ${outcome.message}`;
                costumeState.failedReviewKey = outcome.reviewKey;
                recastState.failedReason = costumeState.failedReason;
                await checkpoint({
                  state: 'failed',
                  error: costumeState.failedReason,
                });
                return 'done';
              }
              if (outcome.performed) return 'retry';
            }
            if (
              !recastReviewPasses(costumeState.reviews.primary) ||
              !recastReviewPasses(costumeState.reviews.secondary)
            ) {
              const defect = costumeReviewDefect(costumeState.reviews);
              const used = costumeState.imageReworks ?? 0;
              if (
                defect.eligible &&
                reworkAllowance > 0 &&
                used < reworkAllowance
              ) {
                // A real objective negative report: freeze the bounded
                // correction and authorize exactly one new image. The current
                // image and its paid reviews stay available for archiving on
                // the next wake, so a crash cannot lose either.
                costumeState.qualityFailure = true;
                costumeState.correctionChecks = defect.failedChecks;
                costumeState.imageReworks = used + 1;
                costumeState.reworkAuthorizedAt = Date.now();
                await checkpoint();
                return 'retry';
              }
              costumeState.failedReason = defect.eligible
                ? reworkAllowance > 0
                  ? `Costume “${costume.key}” for ${entity.name} still failed the visual checks after ${used} repair${used === 1 ? '' : 's'} (${defect.failedChecks
                      .map((check) => check.key)
                      .join(
                        ', '
                      )}). No further paid image was submitted; adjust the costume or start a new cast revision.`
                  : `Costume “${costume.key}” for ${entity.name} needs a local repair, but the saved plan has no rework allowance. No further paid image was submitted; adjust the costume or start a new cast revision.`
                : `Costume “${costume.key}” for ${entity.name} did not pass every visual check (identity, wardrobe or media access). No version was saved.`;
              recastState.failedReason = costumeState.failedReason;
              await checkpoint({
                state: 'failed',
                error: costumeState.failedReason,
              });
              return 'done';
            }
            costumeState.approved = true;
            delete costumeState.failedReason;
            delete costumeState.failedReviewKey;
            delete costumeState.qualityFailure;
            delete costumeState.correctionChecks;
            if (costumeVersion > 1 && costumeState.startRequestId) {
              // Persist approval and the scoped pause atomically. The explicit
              // version start authorized this one costume only; do not advance
              // another character, finalize/start production or wake pending
              // casting in the same tick. A separate ordinary resume is
              // required to continue the saved episode.
              await checkpoint({
                state: 'failed',
                error: `Costume version ${costumeVersion} for ${entity.name} was approved by both independent reviews. Only this look was authorized, so the rest of the episode was not advanced. Review the new look, then resume the saved preparation explicitly to continue.`,
              });
              return 'done';
            }
            await checkpoint();
          }
          continue;
        }

        for (let index = 0; index < recastState.candidateCount; index++) {
          if (recastState.candidates[index]) continue;
          if (manifest.production.budgetLimit != null) {
            const remaining = await remainingDirectorProductionCredits(
              row.userId,
              row.storyId,
              {
                videoModelSlug: manifest.production.videoModelSlug,
                resolution: episodeProductionResolution(
                  manifest.production.videoModelSlug
                ),
                dialogue: true,
                subtitles: manifest.production.subtitles,
                lipSync: true,
                music: false,
                creditLimit: manifest.production.budgetLimit,
                budgetStartedAt: row.budgetStartedAt.toISOString(),
              }
            );
            if (remaining === 0) {
              recastState.failedReason =
                'The original episode budget is exhausted. No further recast candidate was submitted; top up credits or raise the budget explicitly.';
              await checkpoint({
                state: 'failed',
                error: recastState.failedReason,
              });
              return 'done';
            }
          }
          const result = await submitDirectorGeneration({
            userId: row.userId,
            storyId: row.storyId,
            tool: 'create-image',
            modelSlug: manifest.production.imageModelSlug,
            preparationId: id,
            reserveCredits: 0,
            idempotencySeed: recastCandidateSeed(
              id,
              recast.revision,
              entityKey,
              index
            ),
            referenceImageUrls: recastState.referenceUrls,
            input: {
              prompt: recastCandidatePrompt({
                name: entity.name,
                description: entity.description,
                appearanceDescription: appearance.description,
                styleBrief: recastState.styleBrief,
              }),
              aspectRatio: '3:4',
              imageCount: 1,
              autoEnhancePrompt: false,
              toolParams: {
                directorEpisodePreparationId: id,
                directorRecastCandidate: `${entityKey}:${index}`,
              },
            },
          });
          if (!result.ok && result.error === 'insufficient_credits')
            throw new ProductionCreditsRequired();
          if (!result.ok || !result.jobId)
            throw new ProductionError(
              result.message ?? 'Recast generation was not accepted.'
            );
          recastState.candidates[index] = { index, jobId: result.jobId };
          await checkpoint();
        }
        for (const candidate of recastState.candidates) {
          if (candidate.url || candidate.error) continue;
          const [result] = await waiter.peek([candidate.jobId]);
          if (!result.terminal) {
            pending = true;
            continue;
          }
          if (result.status !== 'SUCCEEDED') {
            candidate.error = result.error ?? result.status;
            await checkpoint();
            continue;
          }
          candidate.url = result.assets.find((a) =>
            a.contentType.startsWith('image/')
          )?.url;
          if (!candidate.url) candidate.error = 'No image was returned.';
          await checkpoint();
        }
        if (pending) return 'retry';
        if (!recastState.candidates.some((candidate) => candidate.url)) {
          recastState.failedReason = `Every recast candidate for ${entity.name} failed; no paid retry was sent.`;
          await checkpoint({
            state: 'failed',
            error: recastState.failedReason,
          });
          return 'done';
        }
        for (const candidate of recastState.candidates) {
          if (!candidate.url) continue;
          for (const phase of ['primary', 'secondary'] as const) {
            const outcome = await runReview({
              reviews: recastState.reviews,
              key: recastReviewKey(candidate.index, phase),
              phase,
              candidateUrl: candidate.url,
              referenceUrls: recastState.referenceUrls,
              styleBrief: recastState.styleBrief,
              character: {
                name: entity.name,
                description: entity.description,
                appearanceDescription: appearance.description,
              },
              purpose: 'casting',
            });
            if (outcome.status === 'blocked') {
              recastState.failedReason = outcome.message;
              recastState.failedReviewKey = outcome.reviewKey;
              await checkpoint({ state: 'failed', error: outcome.message });
              return 'done';
            }
            if (outcome.performed && hasUnreviewedCandidates()) return 'retry';
          }
        }
        const selection = selectRecastCandidate(
          recastState.candidates,
          recastState.reviews
        );
        if (!selection) {
          recastState.failedReason = `No candidate for ${entity.name} passed every check in both independent visual reviews. Upload stronger references or start a new cast revision; nothing was selected automatically.`;
          await checkpoint({
            state: 'failed',
            error: recastState.failedReason,
          });
          return 'done';
        }
        recastState.selection = selection;
        await checkpoint();
        // Costume reviews run on the next wake, before any version is frozen.
        return 'retry';
      }
    }

    const versions = new Map<string, CreativeEntityVersion>();
    for (const entity of manifest.entities) {
      let entityId = entity.entityId ?? identity('ent', id, entity.key);
      const old = await getCreativeEntity(row.userId, entityId);
      if (entity.entityId && !old)
        throw new ProductionError('A referenced character is unavailable.');
      let shotReference: string | undefined;
      if (entity.referenceShotVersionId) {
        const [frame] = await db()
          .select()
          .from(s.directorShotVersion)
          .where(
            and(
              eq(s.directorShotVersion.id, entity.referenceShotVersionId),
              eq(s.directorShotVersion.userId, row.userId),
              eq(s.directorShotVersion.storyId, row.storyId),
              eq(s.directorShotVersion.type, 'image'),
              isNull(s.directorShotVersion.deletedAt)
            )
          );
        if (!frame)
          throw new ProductionError(
            'The selected scene reference is unavailable.'
          );
        shotReference = frame.resourceUrl;
      }
      const state = old
        ? await listCreativeEntityVersions(row.userId, entityId)
        : null;
      const base = entity.baseVersionId
        ? state?.versions.find((v) => v.id === entity.baseVersionId)
        : undefined;
      if (entity.baseVersionId && !base)
        throw new ProductionError(
          'The frozen reference version is unavailable.'
        );
      if (progress.entities[entity.key]) {
        const v = state?.versions.find(
          (v) => v.id === progress.entities![entity.key].versionId
        );
        if (!v)
          throw new ProductionError('A prepared character version is missing.');
        versions.set(entity.key, v);
        continue;
      }
      const appearances: CreativeEntityVersion['spec']['appearances'] = [];
      const recastState = recast?.characters[entity.key];
      const selectedCandidate =
        recastState?.selection &&
        recastState.candidates.find(
          (candidate) =>
            candidate.index === recastState.selection!.candidateIndex
        );
      if (recastState && !selectedCandidate?.url)
        throw new ProductionError(
          'The reviewed recast selection is missing; no version was saved.'
        );
      for (const appearance of entity.appearances) {
        if (recastState && selectedCandidate?.url) {
          if (appearance.key !== recastState.appearanceKey)
            if (recastState.appearances?.[appearance.key]?.approved !== true)
              throw new ProductionError(
                'Every recast costume must pass both independent reviews before a character version is saved.'
              );
          if (appearance.key === recastState.appearanceKey) {
            progress.assets[`${entity.key}:${appearance.key}`] = {
              jobId: selectedCandidate.jobId,
              url: selectedCandidate.url,
            };
            appearances.push({
              id: appearance.key,
              name: appearance.key,
              description: appearance.description,
              referenceViews: [
                {
                  id: 'sheet',
                  angle: 'full_body',
                  url: selectedCandidate.url,
                },
              ],
            });
            continue;
          }
          // Costumes are re-derived from the selected face. Reusing the old
          // base appearance would carry the rejected face into later shots.
          const costumeState = recastState.appearances?.[appearance.key];
          const costumeVersion = costumeState?.version ?? 1;
          const activeBrief =
            costumeState?.brief?.trim() || appearance.description;
          const url = await generateReferenceImage({
            assetKey: `${entity.key}:${appearance.key}`,
            seed: recastAppearanceVersionSeed(
              id,
              recast!.revision,
              entity.key,
              appearance.key,
              costumeVersion
            ),
            referenceImageUrls: [selectedCandidate.url],
            prompt: recastCostumeSheetPrompt({
              costumePrompt: costumeVersion > 1 ? undefined : appearance.prompt,
              appearanceDescription: activeBrief,
            }),
            aspectRatio: '3:4',
            toolParams: {
              directorRecastAppearance: `${entity.key}:${appearance.key}`,
              ...(costumeVersion > 1
                ? { directorRecastAppearanceVersion: String(costumeVersion) }
                : {}),
            },
          });
          if (!url) break;
          appearances.push({
            id: appearance.key,
            name: appearance.key,
            description: activeBrief,
            referenceViews: [{ id: 'sheet', angle: 'full_body', url }],
          });
          continue;
        }
        if (appearance.reuseAppearanceId) {
          const a = base?.spec.appearances.find(
            (a) => a.id === appearance.reuseAppearanceId
          );
          if (!a)
            throw new ProductionError(
              'The saved costume reference is unavailable.'
            );
          appearances.push({ ...a, id: appearance.key });
          continue;
        }
        const assetKey = `${entity.key}:${appearance.key}`;
        let asset = progress.assets[assetKey];
        if (!asset) {
          const repair = progress.referenceRepairs?.[assetKey];
          const refs = repair
            ? [repair.sourceUrl]
            : shotReference
              ? [shotReference]
              : (base?.spec.appearances[0]?.referenceViews.map((v) => v.url) ??
                appearances[0]?.referenceViews.map((v) => v.url) ??
                []);
          const result = await submitDirectorGeneration({
            userId: row.userId,
            storyId: row.storyId,
            tool: 'create-image',
            modelSlug: manifest.production.imageModelSlug,
            preparationId: id,
            reserveCredits: 0,
            idempotencySeed: repair
              ? `${id}:${assetKey}:repair:${repair.count}`
              : `${id}:${assetKey}`,
            referenceImageUrls: refs,
            input: {
              prompt: appearance.prompt!,
              aspectRatio: entity.kind === 'character' ? '3:4' : '16:9',
              imageCount: 1,
              autoEnhancePrompt: false,
              toolParams: {
                directorEpisodePreparationId: id,
                directorAppearanceKey: assetKey,
              },
            },
          });
          if (!result.ok && result.error === 'insufficient_credits')
            throw new ProductionCreditsRequired();
          if (!result.ok || !result.jobId)
            throw new ProductionError(
              result.message ?? 'Reference generation was not accepted.'
            );
          asset = progress.assets[assetKey] = { jobId: result.jobId };
          await checkpoint();
        }
        if (!asset.url) {
          const [result] = await waiter.peek([asset.jobId]);
          if (
            !result.terminal ||
            (result.status === 'SUCCEEDED' && !result.assets.length)
          ) {
            pending = true;
            break;
          }
          if (result.status !== 'SUCCEEDED')
            throw new ProductionError(
              `Reference ${assetKey} failed (${result.error}); no automatic paid resubmission.`
            );
          asset.url = result.assets.find((a) =>
            a.contentType.startsWith('image/')
          )?.url;
          if (!asset.url)
            throw new ProductionError('Reference job returned no image.');
          await checkpoint();
        }
        appearances.push({
          id: appearance.key,
          name: appearance.key,
          description: appearance.description,
          referenceViews: [
            {
              id: 'sheet',
              angle: entity.kind === 'character' ? 'full_body' : 'other',
              url: asset.url,
            },
          ],
        });
      }
      if (appearances.length !== entity.appearances.length) continue;
      if (!old) {
        const urls = appearances.flatMap((a) =>
          a.referenceViews.map((v) => v.url)
        );
        const created = await createCreativeEntity(
          row.userId,
          {
            kind: entity.kind,
            name: entity.name,
            description: entity.description,
            refs: urls,
            thumbUrl: urls[0],
            originStoryId: row.storyId,
            voiceId: entity.voiceId,
          },
          entityId
        );
        if (!created)
          throw new ProductionError('Reference identity could not be saved.');
      }
      if (
        !(await appendCreativeEntityReferences(
          row.userId,
          entityId,
          appearances.flatMap((appearance) =>
            appearance.referenceViews.map((view) => view.url)
          )
        ))
      )
        throw new ProductionError(
          'Prepared references could not be attached to their owned character.'
        );
      if (
        !(await attachDirectorSeriesAnchor(row.userId, row.storyId, entityId))
      )
        if (!(await attachStoryEntity(row.userId, row.storyId, entityId)))
          throw new ProductionError(
            'Character cannot be attached to this episode.'
          );
      const version = await saveCreativeEntityVersion(row.userId, entityId, {
        baseRevisionId: state?.currentRevisionId ?? null,
        spec: {
          schemaVersion: 1,
          identity: {
            description: entity.description,
            distinguishingFeatures:
              base?.spec.identity.distinguishingFeatures ?? entity.description,
          },
          appearances,
          voices: entity.voiceId
            ? [{ locale: entity.locale, voiceId: entity.voiceId }]
            : (base?.spec.voices ?? []),
        },
      });
      progress.entities[entity.key] = { entityId, versionId: version.id };
      versions.set(entity.key, version);
      await checkpoint();
    }
    if (pending) return 'retry';
    if (progress.reviewRepairedReferences) {
      progress.reviewRepairedReferences = false;
      await checkpoint({
        state: 'failed',
        error:
          'Reference correction complete. Review the updated reference, then resume the saved episode.',
      });
      return 'done';
    }
    const binding = (b: {
      entity: string;
      appearance: string;
    }): DirectorEntityBinding => {
      const entry = progress.entities![b.entity],
        v = versions.get(b.entity),
        a = v?.spec.appearances.find((a) => a.id === b.appearance);
      if (!entry || !a)
        throw new ProductionError('A frozen appearance is missing.');
      return {
        entityId: entry.entityId,
        entityVersionId: entry.versionId,
        appearanceId: a.id,
        referenceViewIds: a.referenceViews.map((v) => v.id),
      };
    };
    for (const shot of manifest.shots) {
      const shotId = progress.shotIds![shot.key];
      const old = await getDirectorShotSpec(row.userId, row.storyId, shotId);
      // A recast changes the frozen character version, so every shot that
      // features it needs a new specification revision; the old approved
      // pictures must not stand in for the new face.
      const recastAffected = Boolean(
        recast &&
          !recast.completedAt &&
          shot.cast.some((entry) => recast.characters[entry.entity])
      );
      if (shot.reuseSpecRevisionId && !recastAffected) {
        if (old?.id !== shot.reuseSpecRevisionId)
          throw new ProductionError(
            'The approved shot changed during preparation.'
          );
        continue;
      }
      await saveDirectorShotSpec(row.userId, shotId, {
        baseRevisionId: old?.id ?? null,
        spec: {
          schemaVersion: 1,
          cast: shot.cast.map(binding),
          location: shot.location ? binding(shot.location) : null,
          props: shot.props.map(binding),
          camera: shot.camera,
          action: shot.action,
          ...(shot.initialState ? { initialState: shot.initialState } : {}),
          targetDurationMs: shot.sourceDurationMs,
          aspectRatio: '9:16',
          continuity: { mode: 'independent' },
        },
      });
    }
    const dialogue = await getDirectorDialogue(row.userId, row.storyId);
    const lines = manifest.dialogue.map(
      ({ shot, entity, voiceVersionId, ...line }) => ({
        ...line,
        shotId: progress.shotIds![shot],
        entityId: progress.entities![entity].entityId,
        entityVersionId: voiceVersionId ?? progress.entities![entity].versionId,
      })
    );
    const saved = await saveDirectorDialogue(row.userId, row.storyId, {
      expectedRevision: dialogue.revision,
      lines,
    });
    const remaining = await remainingDirectorProductionCredits(
      row.userId,
      row.storyId,
      {
        videoModelSlug: manifest.production.videoModelSlug,
        resolution: episodeProductionResolution(
          manifest.production.videoModelSlug
        ),
        dialogue: true,
        subtitles: manifest.production.subtitles,
        lipSync: true,
        music: false,
        creditLimit: manifest.production.budgetLimit ?? null,
        budgetStartedAt: row.budgetStartedAt.toISOString(),
      }
    );
    if (remaining === 0)
      throw new ProductionError('The episode budget is exhausted.');
    const { lipsyncModelSlug, subtitles, endCard, ...production } =
      manifest.production;
    // The inherited US$ review allowance is spent across every run of this
    // episode, including the reviews paid during this recast.
    let autoReview = production.autoReview;
    if (autoReview) {
      const priorReviewUsd = await priorRunsReviewSpendUsd(
          row.userId,
          row.storyId
        ),
        recastReviewUsd = recastReviewSpend(),
        reviewRemaining = remainingReviewBudgetUsd(
          autoReview.budgetUsd,
          priorReviewUsd + recastReviewUsd
        );
      if (reviewRemaining <= 0)
        throw new ProductionError(
          'The original visual review budget for this episode is exhausted; production stays paused instead of skipping review.'
        );
      autoReview = { ...autoReview, budgetUsd: reviewRemaining };
    }
    const run = await startDirectorProduction(
      row.userId,
      row.storyId,
      {
        ...production,
        ...(autoReview ? { autoReview } : {}),
        requestKey: runKey,
        ...(remaining != null ? { budgetLimit: remaining } : {}),
        shotIds: manifest.shots.map((shot) => progress.shotIds![shot.key]),
        reuseSelected: true,
        media: {
          dialogueRevision: saved.revision,
          lipsyncModelSlug,
          subtitles,
          endCard,
          shotEditDurationsMs: Object.fromEntries(
            manifest.shots.map((shot) => [
              progress.shotIds![shot.key],
              shot.editDurationMs,
            ])
          ),
        },
      },
      { ownerType: 'user', ownerId: row.userId },
      row.id
    );
    if (recast && !recast.completedAt)
      recast.completedAt = new Date().toISOString();
    await checkpoint({ state: 'running', runId: run.id, error: null });
    return 'done';
  } catch (error) {
    await checkpoint({
      state: 'failed',
      error:
        error instanceof Error ? error.message : 'Episode preparation failed',
    });
    return 'done';
  } finally {
    await db()
      .update(s.directorEpisodePreparation)
      .set({ leaseUntil: null, leaseToken: null })
      .where(
        and(
          eq(s.directorEpisodePreparation.id, id),
          eq(s.directorEpisodePreparation.leaseToken, token)
        )
      );
  }
}
