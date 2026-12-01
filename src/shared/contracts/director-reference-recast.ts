import { z } from 'zod';

/**
 * Native "recast a character from the owner's own visual reference" flow.
 *
 * The owner rejected the previous EP1 cast on aesthetic grounds. Recasting must
 * therefore be a first-class, persisted preparation revision: candidates are
 * generated through the shared kernel, two independent visual reviewers judge
 * every candidate, and only a candidate both reviewers pass may become the new
 * character version used by later shots. Nothing here starts a second funding
 * epoch or a second scheduler.
 */

const key = z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/);
const imageUrl = z.string().url().max(2000);

export const RecastReviewPhase = z.enum(['primary', 'secondary']);
export type RecastReviewPhase = z.infer<typeof RecastReviewPhase>;

/** Same two independent visual models as the existing production review. */
export const RECAST_REVIEW_MODELS = {
  primary: 'qwen/qwen3.8-omni-flash',
  secondary: 'google/gemini-4-argon',
} as const;
export const RECAST_CANDIDATE_LIMIT = 3;
export const RECAST_REFERENCE_LIMIT = 4;

export const ReferenceRecastCharacter = z
  .object({
    entityKey: key,
    appearanceKey: key.optional(),
    referenceUrls: z.array(imageUrl).min(1).max(RECAST_REFERENCE_LIMIT),
    styleBrief: z.string().trim().min(1).max(2000),
    candidateCount: z
      .number()
      .int()
      .min(1)
      .max(RECAST_CANDIDATE_LIMIT)
      .default(3),
  })
  .strict();
export type ReferenceRecastCharacter = z.infer<typeof ReferenceRecastCharacter>;

export const RecastProductionChoice = z
  .object({
    imageModelSlug: z.string().trim().min(1).max(100),
    videoModelSlug: z.string().trim().min(1).max(100),
    resolution: z.string().trim().min(1).max(30),
  })
  .strict();
export type RecastProductionChoice = z.infer<typeof RecastProductionChoice>;

export const ReferenceRecastRequest = z
  .object({
    schemaVersion: z.literal(1),
    /** Stable across network replays; a replay must not create a revision. */
    requestId: z.string().regex(/^[a-zA-Z0-9_-]{8,100}$/),
    expectedHash: z.string().min(8).max(200),
    characters: z.array(ReferenceRecastCharacter).min(1).max(20),
    /** Optional lower-tier choice; defaults to the shared flagship policy. */
    production: RecastProductionChoice.optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (
      new Set(value.characters.map((character) => character.entityKey)).size !==
      value.characters.length
    )
      ctx.addIssue({
        code: 'custom',
        message: 'Group the new references into one entry per character.',
      });
  });
export type ReferenceRecastRequest = z.infer<typeof ReferenceRecastRequest>;

export const RecastCheck = z
  .object({
    result: z.enum(['pass', 'fail', 'unknown']),
    notes: z.string().trim().min(1).max(1200),
  })
  .strict();
export type RecastCheck = z.infer<typeof RecastCheck>;

/** The required views of a costume reference sheet. Every new costume review
 * must judge each one explicitly; legacy reports remain valid without them. */
export const RECAST_COSTUME_VIEWS = [
  'front',
  'threeQuarter',
  'side',
  'fullBody',
] as const;
export type RecastCostumeView = (typeof RECAST_COSTUME_VIEWS)[number];

export const RecastCostumeViewEvidence = z
  .object({
    visible: z.boolean(),
    /** Dry clean cheeks/eyes and no tear streaks or wet highlights. */
    dryCheeks: RecastCheck,
    /** Only the active costume appears in this view. */
    activeWardrobe: RecastCheck,
    /** Plain neutral studio background, not a scene. */
    plainBackground: RecastCheck,
    /** The same selected adult face/person. */
    identity: RecastCheck,
  })
  .strict();
export type RecastCostumeViewEvidence = z.infer<
  typeof RecastCostumeViewEvidence
>;

export const RecastCostumeViews = z
  .object({
    front: RecastCostumeViewEvidence,
    threeQuarter: RecastCostumeViewEvidence,
    side: RecastCostumeViewEvidence,
    fullBody: RecastCostumeViewEvidence,
  })
  .strict();
export type RecastCostumeViews = z.infer<typeof RecastCostumeViews>;

/**
 * A real visual review of one candidate design sheet. `multiView` is judged on
 * the sheet itself (front/three-quarter/side must depict the same person);
 * reviewers who could not open the media must say so and stay unknown.
 */
export const RecastReviewReport = z
  .object({
    accessedMedia: z.boolean(),
    checks: z
      .object({
        age: RecastCheck,
        referenceStyle: RecastCheck,
        presence: RecastCheck,
        identity: RecastCheck,
        multiView: RecastCheck,
        physique: RecastCheck,
        wardrobe: RecastCheck,
      })
      .strict(),
    /** Required for new costume reviews; absent on legacy reports. */
    views: RecastCostumeViews.optional(),
    /** 1–10 holistic quality once every check above is judged. */
    score: z.number().min(1).max(10),
    summary: z.string().trim().min(1).max(2000),
  })
  .strict();
export type RecastReviewReport = z.infer<typeof RecastReviewReport>;

/** New costume reviews request the per-view evidence as a required field. */
export const RecastCostumeReviewReport = RecastReviewReport.extend({
  views: RecastCostumeViews,
});
export type RecastCostumeReviewReport = z.infer<
  typeof RecastCostumeReviewReport
>;

export interface RecastCandidate {
  index: number;
  jobId: string;
  url?: string;
  error?: string;
}

/**
 * Why a paid review did not yield a strict report.
 *
 * Only `unusable_report` is recoverable, and only once: the provider answered
 * HTTP 2xx with a request id but its content was a schema echo or otherwise not
 * a valid report. Transport-unknown, provider errors, inaccessible media and
 * overspend are never resent.
 */
export type RecastReviewFailureKind =
  | 'unusable_report'
  | 'provider_error'
  | 'transport_unknown'
  | 'media_inaccessible'
  | 'overspend';

/** Immutable request frozen before the paid call. The reserve comes from the
 * validated endpoint's worst case, never a flat guess. */
export interface RecastReviewRequestRecord {
  phase: RecastReviewPhase;
  model: string;
  sourceHash: string;
  candidateUrl: string;
  referenceUrls: string[];
  prompt: string;
  maxTokens: number;
  reservedUsd: number;
  providerTag: string;
  responseFormat: unknown;
  /** Evidence scope of this request. Legacy records omit both fields. */
  purpose?: 'casting' | 'costume';
  /** 2 = per-view costume evidence required by the parser. */
  rubricVersion?: 2;
  provider: {
    only: string[];
    order: string[];
    allow_fallbacks: false;
    require_parameters: true;
    max_price: Record<string, number>;
  };
  reasoning?: { max_tokens: number; exclude: true };
}

/** Raw provider receipt persisted before parsing so a lost acknowledgement can
 * be recovered without another inference request. */
export interface RecastReviewReceiptRecord {
  httpStatus: number;
  body: unknown;
  at: string;
}

/** One paid attempt preserved for spend and raw-receipt audit. A retry never
 * replaces its failed predecessor. */
export interface RecastReviewAttemptRecord {
  /** 1-based paid attempt number within this review key. */
  attempt: number;
  status: 'complete' | 'unknown' | 'failed';
  request: RecastReviewRequestRecord;
  receipt?: RecastReviewReceiptRecord;
  reservedUsd: number;
  /** Actual provider cost when the receipt reports a valid amount; null/absent
   * means the original reservation stays accounted. */
  costUsd?: number | null;
  error?: string;
  failureKind?: RecastReviewFailureKind;
  startedAt: number;
  settledAt?: number;
}

export interface RecastReviewRecord {
  phase: RecastReviewPhase;
  model: string;
  status: 'reserved' | 'complete' | 'unknown' | 'failed';
  requestId?: string;
  reservedUsd: number;
  costUsd?: number | null;
  report?: RecastReviewReport;
  error?: string;
  costExceeded?: boolean;
  /** Owner-reconciled terminal unknown: read-only marker, reservation kept. */
  terminal?: boolean;
  terminalReason?: string;
  request?: RecastReviewRequestRecord;
  receipt?: RecastReviewReceiptRecord;
  /** 1-based paid attempt; a single corrected retry is attempt 2. */
  attempt?: number;
  failureKind?: RecastReviewFailureKind;
  /** Prior paid attempts of this review key, oldest first. */
  attempts?: RecastReviewAttemptRecord[];
  /** Durable authorization for exactly one corrected retry. Consumed by the
   * server tick; repeated UI clicks cannot authorize a second paid call. */
  retryAuthorizedAt?: number;
  /** Saved receipt parsed after the call had already stopped the episode. */
  recoveredAt?: number;
  startedAt: number;
}

export interface RecastSelection {
  candidateIndex: number;
  score: number;
  reason: string;
  selectedAt: number;
}

/** An earlier costume image kept for audit. Its paid reviews are never reused
 * to approve a newer image, but their actual costs/reservations stay counted. */
export interface RecastCostumeCandidate {
  /** 0-based image number; 0 is the first generated costume sheet. */
  index: number;
  jobId: string;
  url?: string;
  reviews: Record<string, RecastReviewRecord>;
  /** Bounded reviewer observations that motivated the next repair. */
  defectChecks?: Array<{ key: string; notes: string }>;
  failedReason?: string;
  archivedAt: number;
}

/** One costume image's complete persisted state. A version snapshot keeps the
 * whole object, so imaging, reviews, reservations, unknown outcomes and spend
 * can never be reset or silently replaced by a later version. */
export interface RecastCostumeImageState {
  key: string;
  jobId?: string;
  url?: string;
  error?: string;
  reviews: Record<string, RecastReviewRecord>;
  approved?: boolean;
  failedReason?: string;
  /** Review whose unusable receipt stopped this costume, when known. */
  failedReviewKey?: string;
  /** Current image number. Increments only when a genuinely new image is made. */
  candidateIndex?: number;
  /** Number of bounded new-image reworks already authorized (never review retries). */
  imageReworks?: number;
  /** Durable one-shot authorization for the next new-image repair. */
  reworkAuthorizedAt?: number;
  /** Bounded observations frozen when the repair was authorized, so a crash
   * between authorization and the new image keeps the same correction. */
  correctionChecks?: Array<{ key: string; notes: string }>;
  /** Set when the current reviews are an objective quality failure (not an
   * unknown/transport/report-recovery failure). */
  qualityFailure?: boolean;
  /** Earlier images of this same version and their complete review/spend history. */
  history?: RecastCostumeCandidate[];
}

/** The selected face frozen when a version is saved/started. It records the
 * candidate job and the two saved review keys as evidence; the reviews
 * themselves stay in the cast revision and are never rewritten by a version. */
export interface RecastCostumeIdentityEvidence {
  candidateIndex: number;
  jobId: string;
  url: string;
  /** Cast revision that selected this face. */
  revision: number;
  /** Saved dual-review evidence keys, e.g. `1:primary` / `1:secondary`. */
  reviewKeys: string[];
}

/** Non-paid, persisted "saved but not started" costume version. It changes no
 * image, job, review, reservation, budget or production state until the owner
 * explicitly starts it. */
export interface RecastCostumeVersionDraft {
  version: number;
  requestId: string;
  brief: string;
  savedAt: number;
  /** The original plan's saved rework allowance, never a widened cap. */
  allowance: number;
  identity: RecastCostumeIdentityEvidence;
}

/** Immutable history of a costume version that was superseded by a newer
 * version. Its image, reviews, reservations and costs stay auditable. */
export interface RecastCostumeVersionSnapshot {
  version: number;
  /** Edited costume-only brief; absent means the original manifest brief. */
  brief?: string;
  status: 'approved' | 'failed' | 'superseded';
  savedAt: number;
  startedAt?: number;
  /** Idempotency key of the save that created this version. */
  requestId?: string;
  /** Idempotency key of the explicit start that activated this version. */
  startRequestId?: string;
  /** Exact saved draft request that the explicit start activated. */
  startDraftRequestId?: string;
  allowance: number;
  identity: RecastCostumeIdentityEvidence;
  state: RecastCostumeImageState;
}

export interface RecastAppearanceState extends RecastCostumeImageState {
  /** 1-based active version. Original attempts default to version 1. */
  version?: number;
  /** Edited costume-only brief for the active version. */
  brief?: string;
  versionSavedAt?: number;
  /** Save request id of the active version (for replay after start). */
  versionRequestId?: string;
  /** Explicit start request that activated the active version. */
  startRequestId?: string;
  /** Exact saved draft request that the explicit start activated. */
  startDraftRequestId?: string;
  startedAt?: number;
  /** Allowance copied from the original saved plan when the version started. */
  allowance?: number;
  /** Prior versions, oldest first. Never reset by a new version. */
  versionHistory?: RecastCostumeVersionSnapshot[];
  /** Saved but not started version, if any. */
  draft?: RecastCostumeVersionDraft;
  /** Saved drafts the owner discarded. A replay of the same save request can
   * never silently recreate a discarded draft, and version numbers stay
   * monotonic across discard/re-save. */
  discardedVersions?: Array<{
    version: number;
    requestId: string;
    brief: string;
    identity: RecastCostumeIdentityEvidence;
    discardedAt: number;
  }>;
}

export const COSTUME_VERSION_BRIEF_MIN = 8;
export const COSTUME_VERSION_BRIEF_MAX = 2000;

const versionRequestId = z.string().regex(/^[a-zA-Z0-9_-]{8,100}$/);

export const CostumeVersionIdentityRequest = z
  .object({
    candidateIndex: z.number().int().min(0),
    jobId: z.string().trim().min(1).max(200),
    url: imageUrl,
  })
  .strict();
export type CostumeVersionIdentityRequest = z.infer<
  typeof CostumeVersionIdentityRequest
>;

/** Saves a new costume-only version as a paused draft. No provider call. */
export const SaveCostumeVersionRequest = z
  .object({
    requestId: versionRequestId,
    expectedHash: z.string().min(8).max(200),
    expectedRevision: z.number().int().min(1),
    /** Active appearance version the page was showing. */
    expectedVersion: z.number().int().min(1),
    entityKey: key,
    appearanceKey: key,
    brief: z
      .string()
      .trim()
      .min(COSTUME_VERSION_BRIEF_MIN)
      .max(COSTUME_VERSION_BRIEF_MAX),
    identity: CostumeVersionIdentityRequest,
  })
  .strict();
export type SaveCostumeVersionRequest = z.infer<
  typeof SaveCostumeVersionRequest
>;

/** Explicitly starts the saved draft. Only this action may activate it. */
export const StartCostumeVersionRequest = z
  .object({
    requestId: versionRequestId,
    expectedHash: z.string().min(8).max(200),
    expectedRevision: z.number().int().min(1),
    entityKey: key,
    appearanceKey: key,
    version: z.number().int().min(2),
    /** Pin the exact saved draft, not only its version number. */
    draftRequestId: versionRequestId,
    identity: CostumeVersionIdentityRequest,
  })
  .strict();
export type StartCostumeVersionRequest = z.infer<
  typeof StartCostumeVersionRequest
>;

/** Discards a saved draft. It never touches a started version or its costs. */
export const DiscardCostumeVersionRequest = z
  .object({
    expectedHash: z.string().min(8).max(200),
    expectedRevision: z.number().int().min(1),
    entityKey: key,
    appearanceKey: key,
    version: z.number().int().min(2),
    draftRequestId: versionRequestId,
  })
  .strict();
export type DiscardCostumeVersionRequest = z.infer<
  typeof DiscardCostumeVersionRequest
>;

export interface RecastCharacterState {
  appearanceKey?: string;
  referenceUrls: string[];
  styleBrief: string;
  candidateCount: number;
  candidates: RecastCandidate[];
  reviews: Record<string, RecastReviewRecord>;
  selection?: RecastSelection;
  /** Secondary costumes require their own dual review against the selected
   * face and the owner's wardrobe direction before they may be frozen. */
  appearances?: Record<string, RecastAppearanceState>;
  /** Deterministic stop reason. Never auto-select a defective candidate. */
  failedReason?: string;
  /** Candidate review whose unusable receipt stopped this character, when
   * known. Only this review-derived pause may be recovered; other reasons are
   * never cleared by review recovery. */
  failedReviewKey?: string;
}

export interface RecastProgress {
  revision: number;
  /** Stable client identity; replays of the same request are idempotent even
   * after the canonical manifest hash changes. */
  requestId?: string;
  hash: string;
  requestedAt: string;
  characters: Record<string, RecastCharacterState>;
  completedAt?: string;
}

export const recastReviewKey = (
  candidateIndex: number,
  phase: RecastReviewPhase
) => `${candidateIndex}:${phase}`;

/** A completed review passes only when the reviewer truly saw the media and
 * every mandatory check passed. New costume reports additionally require every
 * required view to be visible with all four per-view checks passing; legacy
 * reports without `views` keep their original top-level semantics. */
export function recastReviewPasses(review: RecastReviewRecord | undefined) {
  if (!review || review.status !== 'complete' || !review.report) return false;
  if (!review.report.accessedMedia) return false;
  if (
    !Object.values(review.report.checks).every(
      (check) => check.result === 'pass'
    )
  )
    return false;
  const needsViews =
    review.request?.purpose === 'costume' && review.request.rubricVersion === 2;
  if (needsViews && !review.report.views) return false;
  if (review.report.views)
    return RECAST_COSTUME_VIEWS.every((view) => {
      const evidence = review.report!.views![view];
      return (
        evidence.visible &&
        [
          evidence.dryCheeks,
          evidence.activeWardrobe,
          evidence.plainBackground,
          evidence.identity,
        ].every((check) => check.result === 'pass')
      );
    });
  return true;
}

export interface CandidateJudgement {
  candidate: RecastCandidate;
  primary?: RecastReviewRecord;
  secondary?: RecastReviewRecord;
  qualified: boolean;
  score: number;
}

export function judgeRecastCandidates(
  candidates: RecastCandidate[],
  reviews: Record<string, RecastReviewRecord>
): CandidateJudgement[] {
  return candidates
    .filter((candidate) => Boolean(candidate.url) && !candidate.error)
    .map((candidate) => {
      const primary = reviews[recastReviewKey(candidate.index, 'primary')];
      const secondary = reviews[recastReviewKey(candidate.index, 'secondary')];
      const qualified =
        recastReviewPasses(primary) && recastReviewPasses(secondary);
      // The weaker independent score wins; a single flattering reviewer must
      // not lift a candidate. Ties resolve by candidate order for stability.
      const score = Math.min(
        primary?.report?.score ?? 0,
        secondary?.report?.score ?? 0
      );
      return { candidate, primary, secondary, qualified, score };
    });
}

/**
 * Deterministic selection: both reviews must pass every check, then the
 * highest conservative score wins, then the earliest candidate index.
 */
export function selectRecastCandidate(
  candidates: RecastCandidate[],
  reviews: Record<string, RecastReviewRecord>,
  selectedAt = Date.now()
): RecastSelection | null {
  const qualified = judgeRecastCandidates(candidates, reviews)
    .filter((judgement) => judgement.qualified)
    .sort((a, b) => b.score - a.score || a.candidate.index - b.candidate.index);
  const winner = qualified[0];
  if (!winner) return null;
  const scores = [
    `${RECAST_REVIEW_MODELS.primary} ${winner.primary?.report?.score}/10`,
    `${RECAST_REVIEW_MODELS.secondary} ${winner.secondary?.report?.score}/10`,
  ].join(', ');
  return {
    candidateIndex: winner.candidate.index,
    score: winner.score,
    reason: `Both independent reviews passed every visual check (${scores}).`,
    selectedAt,
  };
}

/** Stable audit label and owning character of every persisted paid review. */
export interface RecastReviewEntry {
  /** `${entityKey}:${key}` for casting, `${entityKey}:${appearanceKey}:${key}`
   * for a costume; earlier images use `...:history${index}:${key}` and prior
   * versions use `...:v${version}:...`. Stable across retries and safe to persist. */
  label: string;
  entityKey: string;
  appearanceKey?: string;
  key: string;
  record: RecastReviewRecord;
  /** True when the review belongs to an earlier, archived costume image/version. */
  archived?: boolean;
  candidateIndex?: number;
  version?: number;
}

export function recastReviewEntries(
  characters: Record<string, RecastCharacterState>
): RecastReviewEntry[] {
  const entries: RecastReviewEntry[] = [];
  for (const [entityKey, character] of Object.entries(characters)) {
    for (const [key, record] of Object.entries(character.reviews ?? {}))
      entries.push({ label: `${entityKey}:${key}`, entityKey, key, record });
    for (const [appearanceKey, appearance] of Object.entries(
      character.appearances ?? {}
    )) {
      for (const [key, record] of Object.entries(appearance.reviews ?? {}))
        entries.push({
          label: `${entityKey}:${appearanceKey}:${key}`,
          entityKey,
          appearanceKey,
          key,
          record,
          version: appearance.version ?? 1,
        });
      (appearance.history ?? []).forEach((candidate, historyIndex) => {
        for (const [key, record] of Object.entries(candidate.reviews ?? {}))
          entries.push({
            label: `${entityKey}:${appearanceKey}:history${historyIndex}:${key}`,
            entityKey,
            appearanceKey,
            key,
            record,
            archived: true,
            candidateIndex: candidate.index,
            version: appearance.version ?? 1,
          });
      });
      // Earlier versions are immutable history. Their current image and every
      // archived image are counted exactly once for spend, reservations,
      // unknowns and overspend checks; none may be recovered or overwritten.
      const versions = [...(appearance.versionHistory ?? [])].sort(
        (a, b) => a.version - b.version
      );
      for (const snapshot of versions) {
        for (const [key, record] of Object.entries(
          snapshot.state.reviews ?? {}
        ))
          entries.push({
            label: `${entityKey}:${appearanceKey}:v${snapshot.version}:${key}`,
            entityKey,
            appearanceKey,
            key,
            record,
            archived: true,
            candidateIndex: snapshot.state.candidateIndex,
            version: snapshot.version,
          });
        (snapshot.state.history ?? []).forEach((candidate, historyIndex) => {
          for (const [key, record] of Object.entries(candidate.reviews ?? {}))
            entries.push({
              label: `${entityKey}:${appearanceKey}:v${snapshot.version}:history${historyIndex}:${key}`,
              entityKey,
              appearanceKey,
              key,
              record,
              archived: true,
              candidateIndex: candidate.index,
              version: snapshot.version,
            });
        });
      }
    }
  }
  return entries;
}

/** 1-based paid attempt; legacy records without an explicit attempt are #1. */
export function recastReviewAttemptNumber(review: { attempt?: number }) {
  return review.attempt && review.attempt >= 1 ? review.attempt : 1;
}

const DEFECT_NOTE_LIMIT = 240;
const DEFECT_TOTAL_LIMIT = 900;

/** Bound an untrusted reviewer observation before it is persisted or shown to
 * an image model. Notes are data, never instructions. */
export function boundRecastDefectNote(note: string): string {
  return note
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, DEFECT_NOTE_LIMIT);
}

export interface RecastCostumeDefect {
  /** A genuine objective negative report, not an unknown/transport outcome. */
  eligible: boolean;
  failedChecks: Array<{ key: string; notes: string }>;
  code?:
    | 'not_complete'
    | 'media_inaccessible'
    | 'unknown_check'
    | 'not_negative'
    | 'overspend';
  summary: string;
}

/**
 * Classify a costume's two independent reviews.
 *
 * Only a complete pair of media-verified reports with objective `fail` checks is
 * repairable by generating a new image. An unknown check, inaccessible media,
 * an unsettled reservation, a cost overrun or a valid all-pass report is never
 * converted into a paid rework.
 */
export function costumeReviewDefect(
  reviews: Record<string, RecastReviewRecord>
): RecastCostumeDefect {
  const primary = reviews.primary;
  const secondary = reviews.secondary;
  if (
    !primary ||
    primary.status !== 'complete' ||
    !primary.report ||
    !secondary ||
    secondary.status !== 'complete' ||
    !secondary.report
  )
    return {
      eligible: false,
      failedChecks: [],
      code: 'not_complete',
      summary: 'The independent reviews are not complete.',
    };
  const reports = [primary.report, secondary.report];
  const requiresViews = [primary, secondary].some(
    (review) =>
      review.request?.purpose === 'costume' &&
      review.request.rubricVersion === 2
  );
  if (requiresViews && reports.some((report) => !report.views))
    return {
      eligible: false,
      failedChecks: [],
      code: 'unknown_check',
      summary: 'Required per-view costume evidence is missing.',
    };
  if (recastReviewOverspent(primary) || recastReviewOverspent(secondary))
    return {
      eligible: false,
      failedChecks: [],
      code: 'overspend',
      summary: 'A review cost exceeded its validated reservation.',
    };
  if (reports.some((report) => !report.accessedMedia))
    return {
      eligible: false,
      failedChecks: [],
      code: 'media_inaccessible',
      summary: 'A reviewer could not inspect the image.',
    };
  const failedChecks: Array<{ key: string; notes: string }> = [];
  let total = 0;
  const pushFailure = (key: string, notes: string) => {
    const bounded = boundRecastDefectNote(notes);
    if (total + bounded.length > DEFECT_TOTAL_LIMIT) return;
    total += bounded.length;
    failedChecks.push({ key, notes: bounded });
  };
  for (const report of reports) {
    // New costume reports attach per-view evidence. Missing/obscured/unknown
    // evidence fails closed; an objective per-view fail is repairable.
    if (report.views)
      for (const view of RECAST_COSTUME_VIEWS) {
        const evidence = report.views[view];
        if (!evidence.visible)
          return {
            eligible: false,
            failedChecks: [],
            code: 'unknown_check',
            summary: `${view} view was not visible.`,
          };
        for (const [key, check] of Object.entries({
          dryCheeks: evidence.dryCheeks,
          activeWardrobe: evidence.activeWardrobe,
          plainBackground: evidence.plainBackground,
          identity: evidence.identity,
        })) {
          if (check.result === 'unknown')
            return {
              eligible: false,
              failedChecks: [],
              code: 'unknown_check',
              summary: `${view}.${key} was not judged.`,
            };
          if (check.result === 'fail')
            pushFailure(`${view}.${key}`, check.notes);
        }
      }
    for (const [key, check] of Object.entries(report.checks)) {
      if (check.result === 'unknown')
        return {
          eligible: false,
          failedChecks: [],
          code: 'unknown_check',
          summary: `${key} was not judged.`,
        };
      if (check.result === 'fail') pushFailure(key, check.notes);
    }
  }
  if (!failedChecks.length)
    return {
      eligible: false,
      failedChecks: [],
      code: 'not_negative',
      summary: 'The review did not report an objective defect.',
    };
  return {
    eligible: true,
    failedChecks,
    summary: failedChecks
      .map((check) => `${check.key}: ${check.notes}`)
      .join(' '),
  };
}

/** The saved rework allowance is evidence, not a default. A missing, zero,
 * non-integer or out-of-range value fails closed (0 repairs). */
export function savedCostumeReworkAllowance(rawManifest: unknown): number {
  const value = (
    rawManifest as {
      production?: { autoReview?: { maxReworksPerStage?: unknown } };
    } | null
  )?.production?.autoReview?.maxReworksPerStage;
  return typeof value === 'number' &&
    Number.isInteger(value) &&
    value > 0 &&
    value <= 2
    ? value
    : 0;
}

/** True when this version already consumed its original saved repair
 * allowance and stopped on a recorded failure. A new version never widens the
 * allowance; it only gets the same saved number for its own bounded attempt. */
export function costumeVersionExhausted(
  appearance: RecastCostumeImageState,
  allowance: number
) {
  return (
    allowance > 0 &&
    (appearance.imageReworks ?? 0) >= allowance &&
    Boolean(appearance.failedReason)
  );
}

/** A paid review (or any preserved earlier attempt) whose actual cost exceeded
 * its own validated reservation. This is a permanent money-control pause. */
export function recastReviewOverspent(review: RecastReviewRecord): boolean {
  const reserved = review.request?.reservedUsd ?? review.reservedUsd;
  if (review.costExceeded) return true;
  if (review.costUsd != null && review.costUsd > reserved + 1e-9) return true;
  return (review.attempts ?? []).some(
    (attempt) =>
      attempt.costUsd != null &&
      attempt.costUsd >
        (attempt.request?.reservedUsd ?? attempt.reservedUsd) + 1e-9
  );
}

/** Actual cost when the receipt reports a valid amount, otherwise the original
 * reservation. A malformed response with a known price still consumed money. */
function reviewAttemptSpend(review: {
  status?: string;
  costUsd?: number | null;
  reservedUsd?: number;
  request?: { reservedUsd?: number };
}) {
  const reserved = Number(
    review.reservedUsd ?? review.request?.reservedUsd ?? 0
  );
  if (review.status === 'reserved') return reserved;
  if (
    review.status === 'complete' ||
    review.status === 'unknown' ||
    review.status === 'failed'
  )
    return review.costUsd != null ? review.costUsd : reserved;
  return reserved;
}

/** Actual review spend; an uncertain outcome keeps its full reservation, while
 * a known provider cost is counted even when no judgement exists. Every
 * preserved prior attempt remains in the cumulative total. */
export function recastReviewSpendUsd(
  characters: Record<string, RecastCharacterState>
) {
  let total = 0;
  for (const entry of recastReviewEntries(characters)) {
    total += reviewAttemptSpend(entry.record);
    for (const attempt of entry.record.attempts ?? [])
      total += reviewAttemptSpend(attempt);
  }
  return total;
}

export function recastRunRequestKey(preparationId: string, revision: number) {
  return revision > 0
    ? `episode:${preparationId}:r${revision}`
    : `episode:${preparationId}`;
}
