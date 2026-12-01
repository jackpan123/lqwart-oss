import 'server-only';

import { requestHash } from '@/platform/kernel/ids';
import { TERMINAL_STATES } from '@/platform/kernel/state';
import {
  reviewCallState,
  splitReviewCalls,
  type ReviewCallLike,
} from '@/platform/production/recast-guards';
import {
  findUnresolvedRecastReviews,
  planUnusableRecastReviewRecovery,
  type RecastReviewRecoveryPlan,
} from '@/platform/production/recast-review-recovery';
import { prepareRecastReview } from '@/platform/production/reference-review';
import { ProductionError } from '@/platform/production/runtime';
import { and, eq, inArray, isNull, notInArray, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import * as s from '@/config/db/schema';
import { reviewSpend } from '@/shared/contracts/director-auto-review';
import { PRODUCTION_CREDITS_REQUIRED } from '@/shared/contracts/director-credit-resume';
import { EpisodePreparationInput } from '@/shared/contracts/director-episode-preparation';
import { DIRECTOR_MODEL_POLICY } from '@/shared/contracts/director-model-policy';
import { PRODUCTION_ACTIVE } from '@/shared/contracts/director-production-run';
import {
  costumeReviewDefect,
  costumeVersionExhausted,
  DiscardCostumeVersionRequest,
  recastReviewEntries,
  recastReviewOverspent,
  recastReviewPasses,
  recastReviewSpendUsd,
  recastRunRequestKey,
  ReferenceRecastRequest,
  SaveCostumeVersionRequest,
  savedCostumeReworkAllowance,
  StartCostumeVersionRequest,
  type CostumeVersionIdentityRequest,
  type RecastAppearanceState,
  type RecastCharacterState,
  type RecastCostumeIdentityEvidence,
  type RecastCostumeImageState,
  type RecastCostumeVersionSnapshot,
  type RecastProductionChoice,
  type RecastProgress,
} from '@/shared/contracts/director-reference-recast';
import { dispatchEpisodePreparation } from '@/shared/lib/platform-client';

import { getAllConfigs } from './config';
import { fetchImageModelCatalog } from './model-catalog';
import { fetchVideoModelCatalog } from './video-catalog';

const mediaBase = () =>
  process.env.NEXT_PUBLIC_MEDIA_BASE_URL || '';
/** Uploaded references live on the storage public domain, which differs from
 * the generated-media domain (same convention as asset-detail). The domain is
 * a runtime setting, so read it once per request instead of guessing a host. */
async function referenceBases() {
  const configs = await getAllConfigs().catch(
    () => ({}) as Record<string, unknown>
  );
  const uploads = [
    configs.r2_domain,
    configs.s3_domain,
    process.env.R2_DOMAIN,
    process.env.S3_DOMAIN,
  ].filter(
    (base): base is string => typeof base === 'string' && base.length > 0
  );
  return { media: mediaBase(), uploads };
}

function classifyReferenceUrl(
  url: string,
  bases: { media: string; uploads: string[] }
): { kind: 'media'; key: string } | { kind: 'upload' } | null {
  try {
    const parsed = new URL(url);
    if (parsed.origin === new URL(bases.media).origin) {
      const key = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
      return key ? { kind: 'media', key } : null;
    }
    return bases.uploads.some((base) => {
      try {
        return new URL(base).origin === parsed.origin;
      } catch {
        return false;
      }
    })
      ? { kind: 'upload' }
      : null;
  } catch {
    return null;
  }
}

/**
 * Ownership is a database fact, not a hostname check. A media URL is accepted
 * only when this user owns the uploaded object, the stored media asset, the
 * character reference, or a shot version that used it.
 *
 * Uploads are recorded with the exact public URL returned by the storage
 * layer: the public base can share the generated-media origin, and the
 * recorded `r2_key` does not necessarily include the storage upload path
 * (a restored example: URL `.../uploads/<digest>.jpg`, `r2_key = <digest>.jpg`).
 * Match the recorded URL first; deriving a key from the path would turn every
 * ordinary prefixed upload into an unowned key (`uploads/<digest>.jpg`).
 */
export async function assertOwnedRecastReferences(
  userId: string,
  urls: string[]
): Promise<void> {
  const bases = await referenceBases();
  for (const url of urls) {
    const reference = classifyReferenceUrl(url, bases);
    if (
      !reference ||
      !/\.(png|jpe?g|webp|gif|avif|heic|heif)$/i.test(new URL(url).pathname)
    )
      throw new ProductionError(
        'Reference images must be image files uploaded to your own LQW Art media library.'
      );
    const [upload] = await db()
      .select({ id: s.assetUpload.id })
      .from(s.assetUpload)
      .where(
        and(
          eq(s.assetUpload.userId, userId),
          eq(s.assetUpload.url, url),
          sql`${s.assetUpload.contentType} like 'image/%'`
        )
      );
    if (upload) continue;
    if (reference.kind === 'media') {
      const [asset] = await db()
        .select({ id: s.mediaAsset.id })
        .from(s.mediaAsset)
        .where(
          and(
            eq(s.mediaAsset.r2Key, reference.key),
            eq(s.mediaAsset.ownerType, 'user'),
            eq(s.mediaAsset.ownerId, userId),
            eq(s.mediaAsset.state, 'STORED'),
            sql`${s.mediaAsset.contentType} like 'image/%'`
          )
        );
      if (asset) continue;
    }
    const [entity] = await db()
      .select({ id: s.creativeEntity.id })
      .from(s.creativeEntity)
      .where(
        and(
          eq(s.creativeEntity.userId, userId),
          sql`(${s.creativeEntity.thumbUrl} = ${url} or coalesce(${s.creativeEntity.refs},'[]')::jsonb @> ${JSON.stringify([url])}::jsonb)`
        )
      );
    if (entity) continue;
    const [version] = await db()
      .select({ id: s.directorShotVersion.id })
      .from(s.directorShotVersion)
      .where(
        and(
          eq(s.directorShotVersion.userId, userId),
          eq(s.directorShotVersion.resourceUrl, url),
          isNull(s.directorShotVersion.deletedAt)
        )
      );
    if (version) continue;
    throw new ProductionError(
      'A reference image is unavailable or belongs to another account.'
    );
  }
}

/**
 * Start an explicit cast revision from the current paused preparation.
 *
 * The old paused run is cancelled (never deleted), so its assets, reviews,
 * reservations and event history remain auditable while it can no longer add
 * paid work. Funding keeps the original budgetStartedAt/creditLimit; only the
 * character versions and affected ShotSpec revisions change.
 */
/**
 * Freeze the new production model choices for a recast. The old EP1 manifest
 * used rejected-generation defaults; a recast must not silently keep them.
 */
async function resolveRecastProduction(
  choice?: RecastProductionChoice
): Promise<RecastProductionChoice> {
  const imageModelSlug = choice?.imageModelSlug ?? DIRECTOR_MODEL_POLICY.image,
    videoModelSlug = choice?.videoModelSlug ?? DIRECTOR_MODEL_POLICY.video,
    resolution = choice?.resolution ?? '720p';
  const [images, videos] = await Promise.all([
    fetchImageModelCatalog(),
    fetchVideoModelCatalog('video.i2v'),
  ]);
  const image = images.createModels.find(
    (model) => model.slug === imageModelSlug
  );
  if (!image)
    throw new ProductionError(
      `Choose an available Create Image model (${imageModelSlug} is not live).`
    );
  // Recast always sends owner references; a text-only model would silently
  // drop them, so require the image-conditioned (i2i) route capability.
  if (!(image.refImagesMax >= 1))
    throw new ProductionError(
      `${imageModelSlug} cannot accept reference images; recast needs an image-conditioned model.`
    );
  // fetchVideoModelCatalog('video.i2v') contains only models with a live
  // image-conditioned route; a t2v-only model is absent and rejected here.
  const video = videos.find((model) => model.slug === videoModelSlug);
  if (!video)
    throw new ProductionError(
      `Choose a video model with a live image-conditioned (i2v) route (${videoModelSlug} is unavailable).`
    );
  if (
    video.resolutions.length > 0 &&
    !video.resolutions.includes(
      resolution as (typeof video.resolutions)[number]
    )
  )
    throw new ProductionError(
      `${videoModelSlug} supports ${video.resolutions.join(', ')}; choose a compatible resolution.`
    );
  return { imageModelSlug, videoModelSlug, resolution };
}

interface InFlightReview {
  key: string;
  call: ReviewCallLike;
}

/** All persisted reviews of a cast revision, including archived images and
 * earlier appearance versions, keyed for audit/reconciliation. */
function recastReviewCalls(recast?: RecastProgress): InFlightReview[] {
  return recastReviewEntries(recast?.characters ?? {}).map((entry) => ({
    key: entry.label,
    call: entry.record,
  }));
}

/** Shared admission fences for starting any paid costume work. They never
 * mutate or refund anything; a failed fence leaves the paused row untouched. */
async function assertNoActiveRecastRun(
  tx: any,
  args: {
    userId: string;
    storyId: string;
    preparationId: string;
    revision: number;
    message: string;
  }
) {
  const [activeRun] = await tx
    .select({ id: s.directorProductionRun.id })
    .from(s.directorProductionRun)
    .where(
      and(
        eq(s.directorProductionRun.userId, args.userId),
        eq(s.directorProductionRun.storyId, args.storyId),
        eq(
          s.directorProductionRun.requestKey,
          recastRunRequestKey(args.preparationId, args.revision)
        )
      )
    )
    .for('update');
  if (activeRun) throw new ProductionError(args.message);
  // A production from an older/newer revision is still an active production
  // for this story; a costume version must not run beside it.
  const [otherActive] = await tx
    .select({ id: s.directorProductionRun.id })
    .from(s.directorProductionRun)
    .where(
      and(
        eq(s.directorProductionRun.userId, args.userId),
        eq(s.directorProductionRun.storyId, args.storyId),
        inArray(s.directorProductionRun.status, [...PRODUCTION_ACTIVE])
      )
    )
    .limit(1);
  if (otherActive) throw new ProductionError(args.message);
}

async function assertNoLiveStoryJob(
  tx: any,
  args: { userId: string; storyId: string; message: string }
) {
  const [liveJob] = await tx
    .select({ id: s.job.id })
    .from(s.job)
    .where(
      and(
        eq(s.job.createdByUserId, args.userId),
        sql`${s.job.input}::jsonb->'toolParams'->>'directorStoryId' = ${args.storyId}`,
        notInArray(s.job.state, [...TERMINAL_STATES])
      )
    )
    .limit(1);
  if (liveJob) throw new ProductionError(args.message);
}

function assertNoUnresolvedRecastReview(
  revisions: RecastProgress[],
  message: string
) {
  if (findUnresolvedRecastReviews(revisions).length)
    throw new ProductionError(message);
}

function assertNoRecastOverspend(revisions: RecastProgress[], message: string) {
  const overspent = revisions
    .flatMap((revision) => recastReviewEntries(revision.characters))
    .find((entry) => recastReviewOverspent(entry.record));
  if (overspent) throw new ProductionError(message);
}

/** The target look's saved pause must not belong to another look on the same
 * character. Other characters/costumes may stay paused: an explicit version
 * start is scoped and stops after its target, so it never wakes them. */
function assertTargetCostumePauseMatches(
  character: RecastCharacterState,
  appearanceKey: string,
  message: string
) {
  const costume = character.appearances?.[appearanceKey];
  if (
    character.failedReason &&
    (!costume?.failedReason || character.failedReason !== costume.failedReason)
  )
    throw new ProductionError(message);
}

function selectedFaceEvidence(
  character: RecastCharacterState,
  revision: number
): {
  selected: { index: number; jobId: string; url?: string };
  evidence: RecastCostumeIdentityEvidence;
} {
  const selected = character.candidates.find(
    (candidate) =>
      candidate.index === character.selection?.candidateIndex &&
      Boolean(candidate.url)
  );
  if (!selected || !character.selection || !selected.url)
    throw new ProductionError(
      'The selected face is not available; no costume version was created.'
    );
  const primaryKey = `${selected.index}:primary`,
    secondaryKey = `${selected.index}:secondary`;
  if (
    !recastReviewPasses(character.reviews[primaryKey]) ||
    !recastReviewPasses(character.reviews[secondaryKey])
  )
    throw new ProductionError(
      'The selected face does not have two passing independent reviews; no costume version was created.'
    );
  return {
    selected: selected as { index: number; jobId: string; url: string },
    evidence: {
      candidateIndex: selected.index,
      jobId: selected.jobId,
      url: selected.url,
      revision,
      reviewKeys: [primaryKey, secondaryKey],
    },
  };
}

function assertRequestedIdentity(
  evidence: RecastCostumeIdentityEvidence,
  requested: CostumeVersionIdentityRequest
) {
  if (
    evidence.candidateIndex !== requested.candidateIndex ||
    evidence.jobId !== requested.jobId ||
    evidence.url !== requested.url
  )
    throw new ProductionError(
      'The selected face changed. Reload the saved episode before creating a new costume version.'
    );
}

/** Every paid review in this cast lineage, counted exactly once across active
 * versions, earlier versions and archived images. */
function recastLineageReviewSpendUsd(revisions: RecastProgress[]) {
  return revisions.reduce(
    (total, revision) => total + recastReviewSpendUsd(revision.characters),
    0
  );
}

function costumeSnapshot(
  appearance: RecastAppearanceState,
  args: {
    version: number;
    identity: RecastCostumeIdentityEvidence;
    allowance: number;
    savedAt?: number;
  }
): RecastCostumeVersionSnapshot {
  const {
    version: _version,
    brief: _brief,
    versionSavedAt,
    versionRequestId,
    startRequestId,
    startDraftRequestId,
    startedAt,
    allowance: _allowance,
    versionHistory: _history,
    draft: _draft,
    discardedVersions: _discarded,
    ...image
  } = appearance;
  const state: RecastCostumeImageState = structuredClone(image);
  return {
    version: args.version,
    ...(appearance.brief ? { brief: appearance.brief } : {}),
    status: appearance.approved
      ? 'approved'
      : appearance.failedReason
        ? 'failed'
        : 'superseded',
    savedAt: args.savedAt ?? versionSavedAt ?? Date.now(),
    ...(startedAt ? { startedAt } : {}),
    ...(versionRequestId ? { requestId: versionRequestId } : {}),
    ...(startRequestId ? { startRequestId } : {}),
    ...(startDraftRequestId ? { startDraftRequestId } : {}),
    allowance: args.allowance,
    identity: args.identity,
    state,
  };
}

interface CostumeSaveUsage {
  entityKey: string;
  appearanceKey: string;
  version: number;
  requestId: string;
  brief?: string;
  identity: RecastCostumeIdentityEvidence;
  allowance: number;
  used: number;
  status: 'draft' | 'started' | 'discarded';
}

/** Find a save request id anywhere in this cast revision. This makes save
 * replays content-complete: the same id cannot silently target another look,
 * identity or brief, and a discarded draft cannot be recreated. */
function findCostumeSaveUsage(
  recast: RecastProgress,
  requestId: string,
  fallbackAllowance: number
): CostumeSaveUsage | undefined {
  for (const [entityKey, character] of Object.entries(recast.characters)) {
    for (const [appearanceKey, appearance] of Object.entries(
      character.appearances ?? {}
    )) {
      if (appearance.draft?.requestId === requestId)
        return {
          entityKey,
          appearanceKey,
          version: appearance.draft.version,
          requestId,
          brief: appearance.draft.brief,
          identity: appearance.draft.identity,
          allowance: appearance.draft.allowance,
          used: 0,
          status: 'draft',
        };
      if (appearance.versionRequestId === requestId)
        return {
          entityKey,
          appearanceKey,
          version: appearance.version ?? 1,
          requestId,
          brief: appearance.brief,
          identity: appearance.versionHistory?.[
            appearance.versionHistory.length - 1
          ]?.identity ?? {
            candidateIndex: -1,
            jobId: '',
            url: '',
            revision: recast.revision,
            reviewKeys: [],
          },
          allowance: appearance.allowance ?? fallbackAllowance,
          used: appearance.imageReworks ?? 0,
          status: 'started',
        };
      for (const snapshot of appearance.versionHistory ?? [])
        if (snapshot.requestId === requestId)
          return {
            entityKey,
            appearanceKey,
            version: snapshot.version,
            requestId,
            brief: snapshot.brief,
            identity: snapshot.identity,
            allowance: snapshot.allowance,
            used: snapshot.state.imageReworks ?? 0,
            status: 'started',
          };
      const discarded = (appearance.discardedVersions ?? []).find(
        (version) => version.requestId === requestId
      );
      if (discarded)
        return {
          entityKey,
          appearanceKey,
          version: discarded.version,
          requestId,
          brief: discarded.brief,
          identity: discarded.identity,
          allowance: appearance.allowance ?? fallbackAllowance,
          used: appearance.imageReworks ?? 0,
          status: 'discarded',
        };
    }
  }
  return undefined;
}

/** Version numbers are monotonic across started drafts, history and discarded
 * drafts. Reusing a number makes old start tabs ambiguous, so never do it. */
function nextCostumeVersion(appearance: RecastAppearanceState) {
  return (
    1 +
    Math.max(
      appearance.version ?? 1,
      appearance.draft?.version ?? 1,
      ...(appearance.versionHistory ?? []).map((version) => version.version),
      ...(appearance.discardedVersions ?? []).map((version) => version.version)
    )
  );
}

/**
 * Start an explicit cast revision from the current paused preparation.
 *
 * Model choices are frozen into the canonical manifest (defaults from the
 * shared flagship policy); the previous manifest/hash/progress are archived.
 * The funding policy keeps the original creditLimit/budgetStartedAt and no old
 * run settings are mutated. A stable requestId makes network replays
 * idempotent even after the canonical hash changes.
 */
export async function requestEpisodeReferenceRecast(
  userId: string,
  storyId: string,
  raw: unknown
) {
  const request = ReferenceRecastRequest.parse(raw);
  const production = await resolveRecastProduction(request.production);
  const requestFingerprint = await requestHash({
    characters: request.characters
      .map((character) => ({
        entityKey: character.entityKey,
        appearanceKey: character.appearanceKey ?? null,
        referenceUrls: [...character.referenceUrls].sort(),
        styleBrief: character.styleBrief.trim(),
        candidateCount: character.candidateCount,
      }))
      .sort((a, b) => a.entityKey.localeCompare(b.entityKey)),
    production,
  });
  await assertOwnedRecastReferences(
    userId,
    request.characters.flatMap((character) => character.referenceUrls)
  );

  const saved = await db().transaction(async (tx: any) => {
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
    if (!story) throw new ProductionError('Episode not found.');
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
    if (!current)
      throw new ProductionError(
        'Save the complete episode plan before recasting a character.'
      );
    const manifest = EpisodePreparationInput.parse(current.manifest);
    const progress = structuredClone(current.progress ?? {}) as {
      recast?: RecastProgress;
      entities?: Record<string, unknown>;
      assets?: Record<string, unknown>;
      referenceRepairs?: Record<string, unknown>;
      recastHistory?: RecastProgress[];
      manifestHistory?: Array<{
        manifest: unknown;
        inputHash: string;
        recast?: RecastProgress;
        progress?: unknown;
        archivedAt: string;
      }>;
      reconciledRunReviews?: Record<
        string,
        {
          runId: string;
          reservedUsd: number;
          reconciledAt: string;
          reason: string;
        }
      >;
      inheritedReviewCalls?: Array<{
        key: string;
        model?: string;
        status?: string;
        reservedUsd: number;
        startedAt?: number;
        reason: string;
      }>;
      [key: string]: unknown;
    };

    // Stable replay identity: the same request never consumes a revision,
    // even though a completed recast already changed the canonical hash.
    const knownReplays = [
      progress.recast,
      ...(progress.recastHistory ?? []),
      ...(progress.manifestHistory ?? []).map((entry) => entry.recast),
    ].filter((entry): entry is RecastProgress => Boolean(entry));
    const replay = knownReplays.find(
      (entry) => entry.requestId === request.requestId
    );
    if (replay) {
      if (replay.hash !== requestFingerprint)
        throw new ProductionError(
          'This recast request id was already used for different content.'
        );
      return current;
    }
    if (current.inputHash !== request.expectedHash)
      throw new ProductionError(
        'Reload the saved episode before recasting a character.'
      );
    if (current.state === 'preparing')
      throw new ProductionError(
        'Preparation is still working. Wait for it to pause before recasting.'
      );

    // Fence every in-flight media job for this story, whether or not a
    // production row exists yet: casting ticks run between Cloud Task wakes.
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
        'Wait for the current media job to finish before recasting.'
      );

    // Unresolved work in the current cast revision blocks a replacement.
    const currentLive = recastReviewCalls(progress.recast).filter(
      ({ call }) => reviewCallState(call) === 'live'
    );
    if (currentLive.length)
      throw new ProductionError(
        `A cast review (${currentLive[0].key}) may still be in flight. Wait for it to end before starting another revision.`
      );

    const previousRevision = progress.recast?.revision ?? 0;
    const runRequestKey = (revision: number) =>
      revision > 0
        ? `episode:${current.id}:r${revision}`
        : `episode:${current.id}`;
    const [activeRun] = await tx
      .select()
      .from(s.directorProductionRun)
      .where(
        and(
          eq(s.directorProductionRun.userId, userId),
          eq(s.directorProductionRun.storyId, storyId),
          eq(
            s.directorProductionRun.requestKey,
            runRequestKey(previousRevision)
          )
        )
      )
      .for('update');
    let inheritedFromRun: Array<{
      key: string;
      call: ReviewCallLike;
      reason: string;
    }> = [];
    if (activeRun) {
      if (
        !['paused', 'succeeded', 'cancelled', 'stale'].includes(
          activeRun.status
        )
      )
        throw new ProductionError(
          'Pause the current production before recasting a character.'
        );
      const runSteps = await tx
        .select({
          id: s.directorProductionStep.id,
          status: s.directorProductionStep.status,
        })
        .from(s.directorProductionStep)
        .where(eq(s.directorProductionStep.runId, activeRun.id));
      const reconciledRunKeys = new Set(
        Object.keys(
          (progress.reconciledRunReviews ?? {}) as Record<string, unknown>
        )
      );
      const { live, terminalUnknown } = splitReviewCalls(activeRun.settings, {
        runStatus: activeRun.status,
        hasLiveLease: Boolean(
          activeRun.leaseUntil && activeRun.leaseUntil.getTime() > Date.now()
        ),
        stepStatuses: new Map(
          runSteps.map((step: { id: string; status: string }) => [
            step.id,
            step.status,
          ])
        ),
        reconciledKeys: reconciledRunKeys,
      });
      if (live.length)
        throw new ProductionError(
          `A model review (${live[0][0]}) may still be in flight. Wait for it to end before recasting.`
        );
      inheritedFromRun = terminalUnknown.map(([key, call]) => ({
        key,
        call,
        reason:
          'Terminal historical unknown in the superseded run; reservation retained.',
      }));
      if (activeRun.status === 'paused')
        await tx
          .update(s.directorProductionRun)
          .set({
            status: 'cancelled',
            cancelRequestedAt: new Date(),
            error: 'Superseded by a new character recast.',
            nextWakeAt: null,
          })
          .where(eq(s.directorProductionRun.id, activeRun.id));
    }
    const inheritedFromPrep = recastReviewCalls(progress.recast)
      .filter(({ call }) => reviewCallState(call) === 'terminalUnknown')
      .map(({ key, call }) => ({
        key,
        call,
        reason:
          'Terminal historical unknown in the superseded cast revision; reservation retained.',
      }));

    const characters: Record<string, RecastCharacterState> = {};
    for (const requested of request.characters) {
      const entity = manifest.entities.find(
        (entry) => entry.key === requested.entityKey
      );
      if (!entity || entity.kind !== 'character')
        throw new ProductionError(
          `Choose an existing character to recast (${requested.entityKey}).`
        );
      const appearance = requested.appearanceKey
        ? entity.appearances.find(
            (entry) => entry.key === requested.appearanceKey
          )
        : entity.appearances[0];
      if (!appearance)
        throw new ProductionError(
          `Choose an existing look for ${entity.name}.`
        );
      characters[entity.key] = {
        appearanceKey: appearance.key,
        referenceUrls: [...new Set(requested.referenceUrls)],
        styleBrief: requested.styleBrief.trim(),
        candidateCount: requested.candidateCount,
        candidates: [],
        reviews: {},
      };
      // The previous face, its paid candidates and its prepared version can no
      // longer be treated as inputs to this revision.
      delete progress.entities?.[entity.key];
      for (const key of Object.keys(progress.assets ?? {}))
        if (key.startsWith(`${entity.key}:`)) delete progress.assets![key];
      for (const key of Object.keys(progress.referenceRepairs ?? {}))
        if (key.startsWith(`${entity.key}:`))
          delete progress.referenceRepairs![key];
    }

    manifest.production.imageModelSlug = production.imageModelSlug;
    manifest.production.videoModelSlug = production.videoModelSlug;
    manifest.production.resolution = production.resolution;
    // The canonical fence must change on every revision even when only
    // references/brief differ (the manifest alone would stay identical).
    const nextHash = await requestHash({
      manifest,
      revision: previousRevision + 1,
      requestFingerprint,
      requestId: request.requestId,
    });

    const previousRecastState = progress.recast;
    if (previousRecastState)
      progress.recastHistory = [
        ...(progress.recastHistory ?? []),
        previousRecastState,
      ];
    progress.manifestHistory = [
      ...(progress.manifestHistory ?? []),
      {
        manifest: current.manifest,
        inputHash: current.inputHash,
        ...(previousRecastState ? { recast: previousRecastState } : {}),
        // Keep the old assets/candidates/entities without nesting every older
        // manifest-history snapshot into this one.
        progress: (() => {
          const { manifestHistory: _history, ...rest } = (current.progress ??
            {}) as Record<string, unknown>;
          return structuredClone(rest);
        })(),
        archivedAt: new Date().toISOString(),
      },
    ];
    const inherited = [...inheritedFromRun, ...inheritedFromPrep];
    if (inherited.length) {
      const merged = new Map(
        (progress.inheritedReviewCalls ?? []).map((entry) => [entry.key, entry])
      );
      for (const { key, call, reason } of inherited)
        merged.set(key, {
          key,
          model:
            typeof (call as { model?: unknown }).model === 'string'
              ? ((call as { model?: string }).model as string)
              : undefined,
          status: call.status,
          reservedUsd: Number(call.reservedUsd ?? 0),
          startedAt: call.startedAt,
          reason,
        });
      progress.inheritedReviewCalls = [...merged.values()];
    }
    const revision = previousRevision + 1;
    progress.recast = {
      revision,
      requestId: request.requestId,
      hash: requestFingerprint,
      requestedAt: new Date().toISOString(),
      characters,
    };

    // Align the episode execution policy with the frozen models while keeping
    // the original funding cap/epoch untouched.
    const [session] = await tx
      .select({
        id: s.directorAgentSession.id,
        scratchpad: s.directorAgentSession.scratchpad,
      })
      .from(s.directorAgentSession)
      .where(
        and(
          eq(s.directorAgentSession.storyId, storyId),
          eq(s.directorAgentSession.userId, userId)
        )
      )
      .for('update');
    const settings = session?.scratchpad?.productionSettings;
    if (session && settings && typeof settings === 'object')
      await tx
        .update(s.directorAgentSession)
        .set({
          scratchpad: {
            ...session.scratchpad,
            productionSettings: {
              ...settings,
              videoModelSlug: production.videoModelSlug,
              resolution: production.resolution,
            },
          },
        })
        .where(eq(s.directorAgentSession.id, session.id));

    const [updated] = await tx
      .update(s.directorEpisodePreparation)
      .set({
        manifest,
        inputHash: nextHash,
        state: 'preparing',
        error: null,
        progress,
        runId: null,
        leaseToken: null,
        leaseUntil: null,
      })
      .where(eq(s.directorEpisodePreparation.id, current.id))
      .returning();
    return updated;
  });
  if (saved.state === 'preparing') await dispatchEpisodePreparation(saved.id);
  return saved;
}

/**
 * Native read-only reconciliation for abandoned paid reviews.
 *
 * The owner explicitly fences unresolved reservations after verifying there is
 * no live work (failed prep, no lease, no in-flight job). No provider call is
 * made, nothing is refunded or declared free, and every reservation stays in
 * the inherited budget. This is the supported path when an old unknown has no
 * receiver-side terminal evidence.
 */
export async function reconcileEpisodeReviews(
  userId: string,
  storyId: string,
  expectedHash: string
) {
  return db().transaction(async (tx: any) => {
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
    if (!story) throw new ProductionError('Episode not found.');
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
    if (!current) throw new ProductionError('Episode preparation not found.');
    if (current.inputHash !== expectedHash)
      throw new ProductionError('Reload the saved episode before reconciling.');
    if (
      current.state !== 'failed' ||
      (current.leaseUntil && current.leaseUntil.getTime() > Date.now())
    )
      throw new ProductionError(
        'Pause the preparation before reconciling abandoned reviews.'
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
        'Wait for the current media job to finish before reconciling.'
      );
    const progress = structuredClone(current.progress ?? {}) as {
      recast?: RecastProgress;
      reconciledRunReviews?: Record<
        string,
        {
          runId: string;
          reservedUsd: number;
          reconciledAt: string;
          reason: string;
        }
      >;
      [key: string]: unknown;
    };
    let reconciled = 0;
    const now = new Date().toISOString();
    for (const { call } of recastReviewCalls(progress.recast)) {
      const record = call as {
        status?: string;
        receipt?: unknown;
        terminal?: boolean;
        reservedUsd?: number;
      };
      if (
        (record.status === 'reserved' || record.status === 'unknown') &&
        !record.receipt &&
        !record.terminal
      ) {
        (call as { terminal?: boolean }).terminal = true;
        (call as { terminalReason?: string }).terminalReason =
          'owner_reconciled_read_only';
        reconciled += 1;
      }
    }
    const revision = progress.recast?.revision ?? 0;
    const [activeRun] = await tx
      .select()
      .from(s.directorProductionRun)
      .where(
        and(
          eq(s.directorProductionRun.userId, userId),
          eq(s.directorProductionRun.storyId, storyId),
          eq(
            s.directorProductionRun.requestKey,
            recastRunRequestKey(current.id, revision)
          )
        )
      )
      .for('update');
    if (activeRun && activeRun.status !== 'running') {
      if (activeRun.leaseUntil && activeRun.leaseUntil.getTime() > Date.now())
        throw new ProductionError(
          'Wait for the production lease to end before reconciling.'
        );
      const steps = await tx
        .select({
          id: s.directorProductionStep.id,
          status: s.directorProductionStep.status,
        })
        .from(s.directorProductionStep)
        .where(eq(s.directorProductionStep.runId, activeRun.id));
      const { live } = splitReviewCalls(activeRun.settings, {
        runStatus: activeRun.status,
        hasLiveLease: false,
        stepStatuses: new Map(
          steps.map((step: { id: string; status: string }) => [
            step.id,
            step.status,
          ])
        ),
      });
      progress.reconciledRunReviews = {
        ...(progress.reconciledRunReviews ?? {}),
      };
      for (const [key, call] of live) {
        progress.reconciledRunReviews[key] = {
          runId: activeRun.id,
          reservedUsd: Number(call.reservedUsd ?? 0),
          reconciledAt: now,
          reason: 'owner_reconciled_read_only',
        };
        reconciled += 1;
      }
    }
    const [saved] = await tx
      .update(s.directorEpisodePreparation)
      .set({ progress })
      .where(eq(s.directorEpisodePreparation.id, current.id))
      .returning();
    return { row: saved, reconciled };
  });
}

/**
 * Native review-only recovery for the paused cast revision.
 *
 * It settles every valid saved receipt for free and authorizes at most one
 * corrected retry for a known unusable HTTP-success report. Candidate images,
 * job ids, revision ids, valid reviews, raw failed receipts and all historical
 * spend stay in place. It refuses transport-unknown calls, active reservations,
 * inaccessible media, overspend, visual failures, superseded revisions and any
 * unrelated stop reason; nothing is deleted or resent.
 */
export async function recoverEpisodeReferenceReviews(
  userId: string,
  storyId: string,
  expectedHash: string,
  expectedRevision: number
) {
  if (!Number.isInteger(expectedRevision) || expectedRevision < 1)
    throw new ProductionError(
      'Reload the saved recast before resuming the visual review.'
    );
  const result = await db().transaction(async (tx: any) => {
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
    if (!story) throw new ProductionError('Episode not found.');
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
    if (!current) throw new ProductionError('Episode preparation not found.');
    if (current.inputHash !== expectedHash)
      throw new ProductionError(
        'Reload the saved episode before recovering visual reviews.'
      );
    if (
      current.state !== 'failed' ||
      (current.leaseUntil && current.leaseUntil.getTime() > Date.now())
    )
      throw new ProductionError(
        'Pause the preparation before recovering visual reviews.'
      );
    const progress = structuredClone(current.progress ?? {}) as {
      recast?: RecastProgress;
      [key: string]: unknown;
    };
    const recast = progress.recast;
    if (!recast || recast.completedAt)
      throw new ProductionError(
        'There is no paused character recast to recover.'
      );
    // Identical references can keep the same canonical hash across revisions
    // (observed on production revisions 1 and 2). The revision, not the hash,
    // proves the page is looking at the current cast revision.
    if (recast.revision !== expectedRevision)
      throw new ProductionError(
        'This page is from an older cast revision. Reload before resuming the visual review.'
      );
    const [activeRun] = await tx
      .select({ id: s.directorProductionRun.id })
      .from(s.directorProductionRun)
      .where(
        and(
          eq(s.directorProductionRun.userId, userId),
          eq(s.directorProductionRun.storyId, storyId),
          eq(
            s.directorProductionRun.requestKey,
            recastRunRequestKey(current.id, recast.revision)
          )
        )
      )
      .for('update');
    if (activeRun)
      throw new ProductionError(
        'This cast revision already started production; use production rework instead of review recovery.'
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
        'Wait for the current media job to finish before recovering reviews.'
      );

    const plan = planUnusableRecastReviewRecovery(recast);
    const recovery = {
      status: plan.status,
      recovered: plan.recovered,
      authorized: plan.authorized,
      blocked: plan.blocked,
      message:
        plan.status === 'recovered'
          ? 'Saved review results were recovered. No new review call was made.'
          : plan.status === 'retry_authorized'
            ? 'Keeping the current candidates. The visual review will run once more within the saved limit.'
            : plan.status === 'blocked'
              ? 'The visual review cannot be resumed automatically. Nothing was changed or charged.'
              : 'The visual review cannot be resumed automatically. Nothing was charged.',
    } satisfies RecastReviewRecoveryPlan & { message: string };
    if (plan.status === 'blocked' || plan.status === 'not_recoverable')
      return { row: current, recovery };

    const [saved] = await tx
      .update(s.directorEpisodePreparation)
      .set({
        progress,
        state: 'preparing',
        error: null,
        leaseToken: null,
        leaseUntil: null,
      })
      .where(eq(s.directorEpisodePreparation.id, current.id))
      .returning();
    return { row: saved, recovery };
  });
  if (result.row.state === 'preparing')
    await dispatchEpisodePreparation(result.row.id);
  return result;
}

/**
 * Native continuation for a paused costume quality failure.
 *
 * The already-paused legacy revision needs an explicit product action because
 * an ordinary resume has no revision/hash fence. This action binds the current
 * owner/story, canonical hash, cast revision, selected face, active in-flight
 * work and lease inside one transaction, then durably authorizes one bounded
 * new-image repair. Repeating it while that repair is pending returns the same
 * state and never allocates another paid image.
 */
export async function authorizeEpisodeCostumeRework(
  userId: string,
  storyId: string,
  input: {
    expectedHash: string;
    expectedRevision: number;
    entityKey: string;
    appearanceKey: string;
  }
) {
  if (
    !input.expectedHash ||
    !input.entityKey ||
    !input.appearanceKey ||
    !Number.isInteger(input.expectedRevision) ||
    input.expectedRevision < 1
  )
    throw new ProductionError(
      'Reload the saved episode before repairing a look.'
    );
  const result = await db().transaction(async (tx: any) => {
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
    if (!story) throw new ProductionError('Episode not found.');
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
    if (!current) throw new ProductionError('Episode preparation not found.');
    if (current.inputHash !== input.expectedHash)
      throw new ProductionError(
        'Reload the saved episode before repairing a look.'
      );
    const manifest = EpisodePreparationInput.parse(current.manifest);
    const progress = structuredClone(current.progress ?? {}) as {
      recast?: RecastProgress;
      [key: string]: unknown;
    };
    const recast = progress.recast;
    if (!recast || recast.completedAt)
      throw new ProductionError(
        'There is no paused character recast to repair.'
      );
    if (recast.revision !== input.expectedRevision)
      throw new ProductionError(
        'This page is from an older cast revision. Reload before repairing a look.'
      );
    const character = recast.characters[input.entityKey];
    const entity = manifest.entities.find(
      (entry) => entry.key === input.entityKey
    );
    const appearance = entity?.appearances.find(
      (entry) => entry.key === input.appearanceKey
    );
    if (
      !character ||
      !entity ||
      entity.kind !== 'character' ||
      !appearance ||
      appearance.key === character.appearanceKey
    )
      throw new ProductionError('Choose the failed secondary look to repair.');
    const selected = character.candidates.find(
      (candidate) =>
        candidate.index === character.selection?.candidateIndex &&
        Boolean(candidate.url)
    );
    if (!selected)
      throw new ProductionError(
        'The selected face is not available for this repair.'
      );
    const costume = character.appearances?.[input.appearanceKey];
    const allowance = savedCostumeReworkAllowance(current.manifest);
    const allRevisions = [
      recast,
      ...((progress.recastHistory as RecastProgress[] | undefined) ?? []),
    ];

    const assertNoActiveRun = async () => {
      const [activeRun] = await tx
        .select({ id: s.directorProductionRun.id })
        .from(s.directorProductionRun)
        .where(
          and(
            eq(s.directorProductionRun.userId, userId),
            eq(s.directorProductionRun.storyId, storyId),
            eq(
              s.directorProductionRun.requestKey,
              recastRunRequestKey(current.id, recast.revision)
            )
          )
        )
        .for('update');
      if (activeRun)
        throw new ProductionError(
          'This cast revision already started production; use production rework instead of a look repair.'
        );
    };
    const assertNoLiveJob = async () => {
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
          'Wait for the current media job to finish before repairing a look.'
        );
    };
    const assertNoUnresolvedReview = () => {
      if (findUnresolvedRecastReviews(allRevisions).length)
        throw new ProductionError(
          'A visual review may still be in flight. Wait for it to end before repairing a look.'
        );
    };
    const assertNoOverspend = () => {
      const overspent = allRevisions
        .flatMap((revision) => recastReviewEntries(revision.characters))
        .find((entry) => recastReviewOverspent(entry.record));
      if (overspent)
        throw new ProductionError(
          'A visual review cost exceeded its validated reservation. Production stays paused for review; no further paid work was started.'
        );
    };
    const assertNoOtherStops = () => {
      if (
        Object.entries(recast.characters).some(
          ([key, state]) => key !== input.entityKey && state.failedReason
        ) ||
        Object.entries(character.appearances ?? {}).some(
          ([key, state]) =>
            key !== input.appearanceKey && state.failedReason && !state.approved
        ) ||
        (character.failedReason &&
          (!costume?.failedReason ||
            character.failedReason !== costume.failedReason))
      )
        throw new ProductionError(
          'Another part of this cast is paused. Resolve that stop before repairing this look.'
        );
    };

    // A repeated click while the same authorized repair is pending is
    // idempotent. A pure already-running reply is read-only: it never clears a
    // lease, error or attached run. A crashed failed row is resumed only after
    // every same-transaction fence passes.
    if (costume?.reworkAuthorizedAt) {
      await assertNoActiveRun();
      if (current.runId)
        throw new ProductionError(
          'This episode already has an active production; use production rework instead of a look repair.'
        );
      if (current.state === 'preparing')
        return {
          row: current,
          repair: {
            status: 'repairing' as const,
            message:
              'This look repair is already in progress. No additional paid image will be submitted.',
            entityKey: input.entityKey,
            appearanceKey: input.appearanceKey,
            attempt: costume.imageReworks ?? 1,
            maxAttempts: allowance,
          },
        };
      if (current.state !== 'failed')
        throw new ProductionError(
          'The look repair is not in a resumable state.'
        );
      if (current.leaseUntil && current.leaseUntil.getTime() > Date.now())
        throw new ProductionError(
          'Wait for the current preparation lease to end before resuming the look repair.'
        );
      await assertNoLiveJob();
      assertNoUnresolvedReview();
      assertNoOverspend();
      assertNoOtherStops();
      // A recorded stop is a real pause, not a crash. In particular the
      // existing credit-resume path owns PRODUCTION_CREDITS_REQUIRED and must
      // continue the authorized attempt after a top-up; this action must not
      // erase it. Only a failed row with no recorded stop can be a safe crash
      // continuation.
      if (current.error)
        throw new ProductionError(
          current.error === PRODUCTION_CREDITS_REQUIRED
            ? 'The look repair is paused for credits. The selected face, earlier looks and all costs are preserved; the existing credit-resume path will continue it after a top-up.'
            : 'The look repair is paused for a non-quality reason. Resolve that stop before resuming; no additional paid image will be allocated.'
        );
      if (!costume.imageReworks || costume.imageReworks < 1)
        throw new ProductionError(
          'The saved look repair has no authorized image attempt; nothing was resumed.'
        );
      if (
        !costume.correctionChecks?.length &&
        !costume.history?.length &&
        !costume.url
      )
        throw new ProductionError(
          'The saved look repair has no recoverable correction; nothing was resumed.'
        );
      const [saved] = await tx
        .update(s.directorEpisodePreparation)
        .set({
          state: 'preparing',
          error: null,
          leaseToken: null,
          leaseUntil: null,
        })
        .where(eq(s.directorEpisodePreparation.id, current.id))
        .returning();
      return {
        row: saved,
        repair: {
          status: 'repairing' as const,
          message:
            'The saved look repair is resuming. No additional paid image will be allocated.',
          entityKey: input.entityKey,
          appearanceKey: input.appearanceKey,
          attempt: costume.imageReworks,
          maxAttempts: allowance,
        },
      };
    }

    if (
      !costume ||
      !costume.url ||
      !costume.failedReason ||
      !character.selection
    )
      throw new ProductionError(
        'This look has no saved quality failure to repair.'
      );
    if (
      current.state !== 'failed' ||
      current.runId ||
      (current.leaseUntil && current.leaseUntil.getTime() > Date.now())
    )
      throw new ProductionError(
        'Pause the preparation before repairing a look.'
      );
    await assertNoActiveRun();
    await assertNoLiveJob();
    assertNoUnresolvedReview();
    assertNoOtherStops();
    assertNoOverspend();
    const defect = costumeReviewDefect(costume.reviews);
    if (!defect.eligible)
      throw new ProductionError(
        defect.code === 'overspend'
          ? 'A visual review cost exceeded its validated reservation. Production stays paused for review; no further paid work was started.'
          : 'This look review did not report a repairable objective defect. Nothing was changed.'
      );
    if (allowance <= 0)
      throw new ProductionError(
        'The saved plan has no rework allowance. No paid image was submitted; adjust the costume or start a new cast revision.'
      );
    const used = costume.imageReworks ?? 0;
    if (used >= allowance)
      throw new ProductionError(
        'This look already reached its saved repair limit. Every earlier image and cost is preserved; adjust the costume or start a new cast revision.'
      );
    const attempt = used + 1;
    costume.imageReworks = attempt;
    costume.reworkAuthorizedAt = Date.now();
    costume.qualityFailure = true;
    costume.correctionChecks = defect.failedChecks;
    delete costume.failedReason;
    delete costume.failedReviewKey;
    delete character.failedReason;
    const [saved] = await tx
      .update(s.directorEpisodePreparation)
      .set({
        progress,
        state: 'preparing',
        error: null,
        leaseToken: null,
        leaseUntil: null,
      })
      .where(eq(s.directorEpisodePreparation.id, current.id))
      .returning();
    return {
      row: saved,
      repair: {
        status: 'authorized' as const,
        message: `Repairing this look with a new image (attempt ${attempt} of ${allowance}). The selected face, other looks and all earlier costs are kept.`,
        entityKey: input.entityKey,
        appearanceKey: input.appearanceKey,
        attempt,
        maxAttempts: allowance,
      },
    };
  });
  if (result.row.state === 'preparing')
    await dispatchEpisodePreparation(result.row.id);
  return result;
}

export interface CostumeVersionActionResult {
  status:
    | 'draft_saved'
    | 'draft_replayed'
    | 'started'
    | 'start_replayed'
    | 'discarded';
  entityKey: string;
  appearanceKey: string;
  version: number;
  previousVersion?: number;
  allowance: number;
  used: number;
  brief?: string;
  /** True when the active version has an explicit start request. */
  started?: boolean;
  message: string;
}

const normalizeCostumeBrief = (value: string) =>
  value.trim().replace(/\s+/g, ' ');

function priorRunReviewSpendUsd(
  tx: any,
  userId: string,
  storyId: string
): Promise<number> {
  return tx
    .select({ settings: s.directorProductionRun.settings })
    .from(s.directorProductionRun)
    .where(
      and(
        eq(s.directorProductionRun.userId, userId),
        eq(s.directorProductionRun.storyId, storyId)
      )
    )
    .then((runs: Array<{ settings: unknown }>) =>
      runs.reduce(
        (total, run) =>
          total +
          reviewSpend(
            (run.settings as { reviewCalls?: Record<string, never> } | null)
              ?.reviewCalls ?? {}
          ),
        0
      )
    );
}

/** Quote both mandatory costume reviews against the selected face. This makes
 * no paid inference; it only validates the endpoint and reserves its worst
 * case so a start can reject before mutating or spending. */
async function quoteCostumeVersionReviewsUsd(args: {
  selectedFaceUrl: string;
  referenceUrls: string[];
  styleBrief: string;
  character: {
    name: string;
    description: string;
    appearanceDescription: string;
  };
}) {
  let total = 0;
  for (const phase of ['primary', 'secondary'] as const) {
    const prepared = await prepareRecastReview({
      phase,
      candidateUrl: args.selectedFaceUrl,
      referenceUrls: [args.selectedFaceUrl, ...args.referenceUrls].slice(0, 4),
      styleBrief: args.styleBrief,
      character: args.character,
      purpose: 'costume',
    });
    total += prepared.reservedUsd;
  }
  return Math.round(total * 10000) / 10000;
}

/**
 * Save a new costume-only appearance version as a paused draft.
 *
 * This action deliberately performs no provider call, job, reservation,
 * dispatch or budget-epoch change. It freezes the selected face evidence and
 * keeps the exhausted 2/2 version, its images, reviews, reservations and spend
 * untouched. Only an explicit start may activate the draft.
 */
export async function saveEpisodeCostumeVersion(
  userId: string,
  storyId: string,
  raw: unknown
): Promise<{ row: any; costumeVersion: CostumeVersionActionResult }> {
  const request = SaveCostumeVersionRequest.parse(raw);
  const brief = request.brief.trim();
  return db().transaction(async (tx: any) => {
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
    if (!story) throw new ProductionError('Episode not found.');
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
    if (!current) throw new ProductionError('Episode preparation not found.');
    if (current.inputHash !== request.expectedHash)
      throw new ProductionError(
        'Reload the saved episode before saving a new look version.'
      );
    const manifest = EpisodePreparationInput.parse(current.manifest);
    const progress = structuredClone(current.progress ?? {}) as {
      recast?: RecastProgress;
      recastHistory?: RecastProgress[];
      assets?: Record<string, { jobId: string; url?: string }>;
      entities?: Record<string, { entityId: string; versionId: string }>;
      [key: string]: unknown;
    };
    const recast = progress.recast;
    if (!recast || recast.completedAt)
      throw new ProductionError(
        'There is no paused character recast to version.'
      );
    if (recast.revision !== request.expectedRevision)
      throw new ProductionError(
        'This page is from an older cast revision. Reload before saving a new look version.'
      );
    const character = recast.characters[request.entityKey];
    const entity = manifest.entities.find(
      (entry) => entry.key === request.entityKey
    );
    const appearance = entity?.appearances.find(
      (entry) => entry.key === request.appearanceKey
    );
    if (
      !character ||
      !entity ||
      entity.kind !== 'character' ||
      !appearance ||
      appearance.key === character.appearanceKey
    )
      throw new ProductionError('Choose the failed secondary look to version.');
    const { evidence } = selectedFaceEvidence(character, recast.revision);
    assertRequestedIdentity(evidence, request.identity);

    const costume = character.appearances?.[request.appearanceKey];
    const allowance = savedCostumeReworkAllowance(current.manifest);
    const currentVersion = costume?.version ?? 1;

    // A network replay is content-complete: the same save request id can only
    // mean the same target, selected face and brief. A replay after a start
    // returns the same version; a replay after a discard is rejected rather
    // than silently recreating a draft the owner discarded.
    const usage = findCostumeSaveUsage(recast, request.requestId, allowance);
    if (usage) {
      const usageBrief = normalizeCostumeBrief(
        usage.brief ?? appearance.description
      );
      if (
        usage.entityKey !== request.entityKey ||
        usage.appearanceKey !== request.appearanceKey ||
        usageBrief !== normalizeCostumeBrief(brief) ||
        usage.identity.candidateIndex !== evidence.candidateIndex ||
        usage.identity.jobId !== evidence.jobId ||
        usage.identity.url !== evidence.url
      )
        throw new ProductionError(
          'This costume version request id was already used for different content.'
        );
      if (usage.status === 'discarded')
        throw new ProductionError(
          'This saved costume version draft was already discarded. Use a new request id to save another version; nothing was recreated.'
        );
      return {
        row: current,
        costumeVersion: {
          status:
            usage.status === 'started'
              ? ('start_replayed' as const)
              : ('draft_replayed' as const),
          entityKey: request.entityKey,
          appearanceKey: request.appearanceKey,
          version: usage.version,
          allowance: usage.allowance,
          used: usage.used,
          brief: usage.brief,
          started: usage.status === 'started',
          message:
            'This saved costume version already exists. Nothing was generated, submitted or charged.',
        } satisfies CostumeVersionActionResult,
      };
    }

    if (!costume || !costume.url || !costume.failedReason)
      throw new ProductionError(
        'This look has no saved quality failure to version.'
      );
    if (!costumeVersionExhausted(costume, allowance))
      throw new ProductionError(
        'This look has not reached its saved repair limit. Use the ordinary look repair (or resume the paused preparation) first; no version was created.'
      );
    const defect = costumeReviewDefect(costume.reviews);
    if (costume.qualityFailure !== true && !defect.eligible)
      throw new ProductionError(
        'This look did not end in an objective quality failure. Review recovery cannot be used to wash a real quality stop, and no version was created.'
      );
    if (request.expectedVersion !== currentVersion)
      throw new ProductionError(
        'This page is from an older look version. Reload before saving a new one.'
      );
    if (current.error === PRODUCTION_CREDITS_REQUIRED)
      throw new ProductionError(
        'The look repair is paused for credits. Top up and let the existing credit-resume path finish before saving a new version; nothing was changed.'
      );
    if (
      current.state !== 'failed' ||
      current.runId ||
      (current.leaseUntil && current.leaseUntil.getTime() > Date.now())
    )
      throw new ProductionError(
        'Pause the preparation before saving a new look version.'
      );

    const revisions = [recast, ...(progress.recastHistory ?? [])];
    await assertNoActiveRecastRun(tx, {
      userId,
      storyId,
      preparationId: current.id,
      revision: recast.revision,
      message:
        'This cast revision already started production; use production rework instead of a look version.',
    });
    await assertNoLiveStoryJob(tx, {
      userId,
      storyId,
      message:
        'Wait for the current media job to finish before saving a new look version.',
    });
    assertNoUnresolvedRecastReview(
      revisions,
      'A visual review may still be in flight. Wait for it to end before saving a new look version.'
    );
    assertNoRecastOverspend(
      revisions,
      'A visual review cost exceeded its validated reservation. Production stays paused for review; no new look version was saved.'
    );
    assertTargetCostumePauseMatches(
      character,
      request.appearanceKey,
      'The saved pause belongs to another look. Resolve that stop before saving a new look version.'
    );

    const activeBrief = normalizeCostumeBrief(
      costume.brief ?? appearance.description
    );
    if (normalizeCostumeBrief(brief) === activeBrief)
      throw new ProductionError(
        'Describe a changed costume-only brief before saving a new version.'
      );
    if (
      (costume.versionHistory ?? []).some(
        (version) =>
          normalizeCostumeBrief(version.brief ?? appearance.description) ===
          normalizeCostumeBrief(brief)
      )
    )
      throw new ProductionError(
        'That costume brief was already used by an earlier version. Describe a new costume change; no version was created.'
      );

    const now = Date.now();
    if (costume.draft) {
      if (costume.draft.requestId === request.requestId) {
        if (
          normalizeCostumeBrief(costume.draft.brief) !==
          normalizeCostumeBrief(brief)
        )
          throw new ProductionError(
            'This costume version request id was already used for different content.'
          );
        return {
          row: current,
          costumeVersion: {
            status: 'draft_replayed' as const,
            entityKey: request.entityKey,
            appearanceKey: request.appearanceKey,
            version: costume.draft.version,
            previousVersion: currentVersion,
            allowance: costume.draft.allowance,
            used: 0,
            brief: costume.draft.brief,
            message:
              'This costume version draft was already saved. Saving did not generate, submit or charge; start it explicitly when ready.',
          } satisfies CostumeVersionActionResult,
        };
      }
      throw new ProductionError(
        `Costume version ${costume.draft.version} is already saved but not started. Start or discard it before saving another version.`
      );
    }

    const nextVersion = nextCostumeVersion(costume);
    costume.draft = {
      version: nextVersion,
      requestId: request.requestId,
      brief,
      savedAt: now,
      allowance,
      identity: evidence,
    };
    const [saved] = await tx
      .update(s.directorEpisodePreparation)
      .set({ progress })
      .where(eq(s.directorEpisodePreparation.id, current.id))
      .returning();
    return {
      row: saved,
      costumeVersion: {
        status: 'draft_saved' as const,
        entityKey: request.entityKey,
        appearanceKey: request.appearanceKey,
        version: nextVersion,
        previousVersion: currentVersion,
        allowance,
        used: 0,
        brief,
        message: `Costume version ${nextVersion} saved as a draft. Saving did not generate, submit or charge. The selected face, all ${currentVersion === 1 ? 'earlier' : 'prior-version'} attempts and costs are kept; start this version explicitly when ready.`,
      } satisfies CostumeVersionActionResult,
    };
  });
}

/**
 * Explicitly start the saved costume version. Only this action activates the
 * draft; every identity/hash/revision/version, run/job/review/overspend and
 * original review-budget fence is rechecked under the story/preparation locks.
 */
export async function startEpisodeCostumeVersion(
  userId: string,
  storyId: string,
  raw: unknown
): Promise<{ row: any; costumeVersion: CostumeVersionActionResult }> {
  const request = StartCostumeVersionRequest.parse(raw);

  // Read-only preflight before the transaction: quote both required reviews so
  // an unaffordable start fails before any state mutation. The transaction
  // rechecks the same spend against its locked snapshot below.
  let preflightQuotedUsd = 0;
  {
    const [story] = await db()
      .select({ id: s.directorStory.id })
      .from(s.directorStory)
      .where(
        and(
          eq(s.directorStory.id, storyId),
          eq(s.directorStory.userId, userId),
          isNull(s.directorStory.deletedAt)
        )
      );
    if (!story) throw new ProductionError('Episode not found.');
    const [pre] = await db()
      .select()
      .from(s.directorEpisodePreparation)
      .where(
        and(
          eq(s.directorEpisodePreparation.storyId, storyId),
          eq(s.directorEpisodePreparation.userId, userId)
        )
      );
    if (!pre) throw new ProductionError('Episode preparation not found.');
    if (pre.inputHash !== request.expectedHash)
      throw new ProductionError(
        'Reload the saved episode before starting a new look version.'
      );
    const preManifest = EpisodePreparationInput.parse(pre.manifest);
    const preProgress = (pre.progress ?? {}) as {
      recast?: RecastProgress;
      [key: string]: unknown;
    };
    const preRecast = preProgress.recast;
    if (!preRecast || preRecast.completedAt)
      throw new ProductionError(
        'There is no paused character recast to version.'
      );
    if (preRecast.revision !== request.expectedRevision)
      throw new ProductionError(
        'This page is from an older cast revision. Reload before starting a new look version.'
      );
    const preCharacter = preRecast.characters[request.entityKey];
    const preEntity = preManifest.entities.find(
      (entry) => entry.key === request.entityKey
    );
    const preAppearance = preEntity?.appearances.find(
      (entry) => entry.key === request.appearanceKey
    );
    if (
      !preCharacter ||
      !preEntity ||
      preEntity.kind !== 'character' ||
      !preAppearance ||
      preAppearance.key === preCharacter.appearanceKey
    )
      throw new ProductionError('Choose the failed secondary look to version.');
    const preCostume = preCharacter.appearances?.[request.appearanceKey];
    const preDraft = preCostume?.draft;
    // Quote only the exact saved draft. Replay, stale-version and
    // changed-draft cases are decided under the transaction lock so they get
    // the precise idempotency/staleness error without a provider preflight.
    const exactDraft =
      preCostume?.version !== request.version &&
      preDraft?.version === request.version &&
      preDraft.requestId === request.draftRequestId;
    if (exactDraft && preDraft) {
      const { evidence } = selectedFaceEvidence(
        preCharacter,
        preRecast.revision
      );
      assertRequestedIdentity(evidence, request.identity);
      const authorizedUsd =
        preManifest.production.autoReview?.budgetUsd ?? null;
      if (authorizedUsd != null) {
        try {
          preflightQuotedUsd = await quoteCostumeVersionReviewsUsd({
            selectedFaceUrl: evidence.url,
            referenceUrls: preCharacter.referenceUrls,
            styleBrief: preCharacter.styleBrief,
            character: {
              name: preEntity.name,
              description: preEntity.description,
              appearanceDescription: preDraft.brief,
            },
          });
        } catch (error) {
          throw new ProductionError(
            `The visual review budget for this new look version could not be validated: ${
              error instanceof Error ? error.message : 'unknown error'
            }. The version was not started and nothing was submitted or charged.`
          );
        }
      }
    }
  }

  const result = await db().transaction(async (tx: any) => {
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
    if (!story) throw new ProductionError('Episode not found.');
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
    if (!current) throw new ProductionError('Episode preparation not found.');
    if (current.inputHash !== request.expectedHash)
      throw new ProductionError(
        'Reload the saved episode before starting a new look version.'
      );
    const manifest = EpisodePreparationInput.parse(current.manifest);
    const progress = structuredClone(current.progress ?? {}) as {
      recast?: RecastProgress;
      recastHistory?: RecastProgress[];
      assets?: Record<string, { jobId: string; url?: string }>;
      entities?: Record<string, { entityId: string; versionId: string }>;
      [key: string]: unknown;
    };
    const recast = progress.recast;
    if (!recast || recast.completedAt)
      throw new ProductionError(
        'There is no paused character recast to version.'
      );
    if (recast.revision !== request.expectedRevision)
      throw new ProductionError(
        'This page is from an older cast revision. Reload before starting a new look version.'
      );
    const character = recast.characters[request.entityKey];
    const entity = manifest.entities.find(
      (entry) => entry.key === request.entityKey
    );
    const appearance = entity?.appearances.find(
      (entry) => entry.key === request.appearanceKey
    );
    if (
      !character ||
      !entity ||
      entity.kind !== 'character' ||
      !appearance ||
      appearance.key === character.appearanceKey
    )
      throw new ProductionError('Choose the failed secondary look to version.');
    const { evidence } = selectedFaceEvidence(character, recast.revision);
    assertRequestedIdentity(evidence, request.identity);
    const costume = character.appearances?.[request.appearanceKey];
    if (!costume)
      throw new ProductionError(
        'Save a costume version draft before starting it.'
      );

    // Idempotent replay of the exact explicit start. It is read-only: it never
    // clears a failure, resubmits a job or creates another version.
    if (costume.version === request.version) {
      if (
        costume.startRequestId !== request.requestId ||
        costume.startDraftRequestId !== request.draftRequestId
      )
        throw new ProductionError(
          'This look version was already started with a different request or draft. No further paid work was started; reload before continuing.'
        );
      const reused = {
        status: 'start_replayed' as const,
        entityKey: request.entityKey,
        appearanceKey: request.appearanceKey,
        version: request.version,
        allowance:
          costume.allowance ?? savedCostumeReworkAllowance(current.manifest),
        used: costume.imageReworks ?? 0,
        brief: costume.brief,
        started: true,
        message:
          'This costume version was already started. No additional version or paid submission was created.',
      } satisfies CostumeVersionActionResult;
      // Read-only replay: no dispatch, mutation or paid work. A committed but
      // un-dispatched start is already `preparing` and the reconciler owns it.
      return { row: current, costumeVersion: reused, dispatch: false };
    }
    if ((costume.version ?? 1) >= request.version)
      throw new ProductionError(
        'This page is from an older look version. Reload before starting another.'
      );
    const draft = costume.draft;
    if (
      !draft ||
      draft.version !== request.version ||
      draft.requestId !== request.draftRequestId
    )
      throw new ProductionError(
        'This saved look version draft is no longer current. Reload before starting it.'
      );
    if (
      draft.identity.candidateIndex !== evidence.candidateIndex ||
      draft.identity.jobId !== evidence.jobId ||
      draft.identity.url !== evidence.url
    )
      throw new ProductionError(
        'The selected face changed after this draft was saved. Reload and save a new version; nothing was started.'
      );
    if (current.error === PRODUCTION_CREDITS_REQUIRED)
      throw new ProductionError(
        'The look repair is paused for credits. Top up and let the existing credit-resume path finish before starting a new version; nothing was changed.'
      );
    if (
      current.state !== 'failed' ||
      current.runId ||
      (current.leaseUntil && current.leaseUntil.getTime() > Date.now())
    )
      throw new ProductionError(
        'Pause the preparation before starting a new look version.'
      );

    const revisions = [recast, ...(progress.recastHistory ?? [])];
    await assertNoActiveRecastRun(tx, {
      userId,
      storyId,
      preparationId: current.id,
      revision: recast.revision,
      message:
        'This cast revision already started production; use production rework instead of starting a look version.',
    });
    await assertNoLiveStoryJob(tx, {
      userId,
      storyId,
      message:
        'Wait for the current media job to finish before starting a new look version.',
    });
    assertNoUnresolvedRecastReview(
      revisions,
      'A visual review may still be in flight. Wait for it to end before starting a new look version.'
    );
    assertNoRecastOverspend(
      revisions,
      'A visual review cost exceeded its validated reservation. Production stays paused for review; no look version was started.'
    );
    assertTargetCostumePauseMatches(
      character,
      request.appearanceKey,
      'The saved pause belongs to another look. Resolve that stop before starting a new look version.'
    );

    const authorizedUsd = manifest.production.autoReview?.budgetUsd ?? null;
    if (authorizedUsd != null) {
      const alreadySpent =
        (await priorRunReviewSpendUsd(tx, userId, storyId)) +
        recastLineageReviewSpendUsd(revisions);
      if (alreadySpent + preflightQuotedUsd > authorizedUsd + 1e-9)
        throw new ProductionError(
          'The inherited visual review budget cannot cover the two required reviews for this new look version. The selected face, earlier attempts and all costs are kept; no version was started and nothing was submitted.'
        );
    }

    const allowance = savedCostumeReworkAllowance(current.manifest);
    const previousVersion = costume.version ?? 1;
    const previousSavedAt =
      costume.versionSavedAt ??
      (Number.isFinite(Date.parse(recast.requestedAt))
        ? Date.parse(recast.requestedAt)
        : Date.now());
    const snapshot = costumeSnapshot(costume, {
      version: previousVersion,
      identity: evidence,
      allowance: costume.allowance ?? allowance,
      savedAt: previousSavedAt,
    });
    // Activation resets only the active image state. Every prior version and
    // discarded-draft tombstone survives; deleting the whole costume object
    // must not erase this audit/spend history.
    const versionHistory = [...(costume.versionHistory ?? []), snapshot];
    const discardedVersions = [...(costume.discardedVersions ?? [])];

    // Activate the new version only now. The selected face candidates and
    // their reviews are untouched; other approved looks and voices stay in
    // progress/manifest. A new stable seed guarantees a genuinely new image.
    for (const key of Object.keys(costume)) delete (costume as any)[key];
    Object.assign(costume, {
      key: request.appearanceKey,
      reviews: {},
      version: draft.version,
      brief: draft.brief,
      versionSavedAt: draft.savedAt,
      versionRequestId: draft.requestId,
      startRequestId: request.requestId,
      startDraftRequestId: request.draftRequestId,
      startedAt: Date.now(),
      allowance: draft.allowance,
      candidateIndex: 0,
      imageReworks: 0,
      versionHistory,
      ...(discardedVersions.length ? { discardedVersions } : {}),
    } satisfies RecastAppearanceState);
    delete progress.assets?.[`${request.entityKey}:${request.appearanceKey}`];
    if (progress.entities) delete progress.entities[request.entityKey];
    delete character.failedReason;
    delete character.failedReviewKey;

    const [saved] = await tx
      .update(s.directorEpisodePreparation)
      .set({
        progress,
        state: 'preparing',
        error: null,
        leaseToken: null,
        leaseUntil: null,
      })
      .where(eq(s.directorEpisodePreparation.id, current.id))
      .returning();
    return {
      row: saved,
      costumeVersion: {
        status: 'started' as const,
        entityKey: request.entityKey,
        appearanceKey: request.appearanceKey,
        version: draft.version,
        previousVersion,
        allowance: draft.allowance,
        used: 0,
        brief: draft.brief,
        started: true,
        message: `Costume version ${draft.version} started. Only this look will be generated with two independent reviews; the selected face, prior ${previousVersion === 1 ? 'attempts' : `version ${previousVersion}`} and all costs are kept.`,
      } satisfies CostumeVersionActionResult,
      dispatch: true,
    };
  });
  if (result.dispatch && result.row.state === 'preparing')
    await dispatchEpisodePreparation(result.row.id);
  return { row: result.row, costumeVersion: result.costumeVersion };
}

/**
 * Discard a saved-but-not-started draft. No image, review, cost or current
 * version is touched; a started version can never be discarded this way.
 */
export async function discardEpisodeCostumeVersion(
  userId: string,
  storyId: string,
  raw: unknown
) {
  const request = DiscardCostumeVersionRequest.parse(raw);
  return db().transaction(async (tx: any) => {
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
    if (!story) throw new ProductionError('Episode not found.');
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
    if (!current) throw new ProductionError('Episode preparation not found.');
    if (current.inputHash !== request.expectedHash)
      throw new ProductionError(
        'Reload the saved episode before discarding the look version draft.'
      );
    const progress = structuredClone(current.progress ?? {}) as {
      recast?: RecastProgress;
      [key: string]: unknown;
    };
    const recast = progress.recast;
    if (!recast || recast.completedAt)
      throw new ProductionError(
        'There is no paused character recast to version.'
      );
    if (recast.revision !== request.expectedRevision)
      throw new ProductionError(
        'This page is from an older cast revision. Reload before discarding the look version draft.'
      );
    const costume =
      recast.characters[request.entityKey]?.appearances?.[
        request.appearanceKey
      ];
    if (!costume)
      throw new ProductionError('This look has no saved version draft.');
    if ((costume.version ?? 1) >= request.version)
      throw new ProductionError(
        'This look version was already started and cannot be discarded.'
      );
    if (!costume.draft)
      return {
        row: current,
        costumeVersion: {
          status: 'discarded' as const,
          entityKey: request.entityKey,
          appearanceKey: request.appearanceKey,
          version: request.version,
          allowance: savedCostumeReworkAllowance(current.manifest),
          used: costume.imageReworks ?? 0,
          message: 'No saved look version draft remains. Nothing was changed.',
        } satisfies CostumeVersionActionResult,
      };
    if (
      costume.draft.version !== request.version ||
      costume.draft.requestId !== request.draftRequestId
    )
      throw new ProductionError(
        'This saved look version draft is no longer current. Reload before discarding it.'
      );
    // Keep a tombstone so a delayed replay of the same save request cannot
    // recreate the discarded draft, and so version numbers stay monotonic.
    costume.discardedVersions = [
      ...(costume.discardedVersions ?? []),
      {
        version: costume.draft.version,
        requestId: costume.draft.requestId,
        brief: costume.draft.brief,
        identity: costume.draft.identity,
        discardedAt: Date.now(),
      },
    ];
    delete costume.draft;
    const [saved] = await tx
      .update(s.directorEpisodePreparation)
      .set({ progress })
      .where(eq(s.directorEpisodePreparation.id, current.id))
      .returning();
    return {
      row: saved,
      costumeVersion: {
        status: 'discarded' as const,
        entityKey: request.entityKey,
        appearanceKey: request.appearanceKey,
        version: request.version,
        allowance: savedCostumeReworkAllowance(current.manifest),
        used: costume.imageReworks ?? 0,
        message:
          'Look version draft discarded. The selected face, earlier attempts and all costs are unchanged; nothing was generated or charged.',
      } satisfies CostumeVersionActionResult,
    };
  });
}

/** New run identity: stable per revision, distinct from the previous run. */
export function recastRevisionOf(progress: unknown): number {
  const recast = (progress as { recast?: RecastProgress } | null)?.recast;
  return recast?.revision ?? 0;
}
