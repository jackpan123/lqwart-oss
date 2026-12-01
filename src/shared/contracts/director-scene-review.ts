import { z } from 'zod';

const result = z
  .object({
    result: z.enum(['pass', 'fail']),
    notes: z.string().trim().min(1).max(2000),
  })
  .strict();

export const DirectorSceneReviewChecks = z
  .object({
    lipSync: result,
    appearance: result,
    posture: result,
    sceneContinuity: result,
  })
  .strict();

/** Independent playback observations, deliberately not a director-agent tool. */
export const DirectorSceneReviewInput = z
  .object({
    exportId: z.string().trim().min(1).max(120),
    expectedFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    playbackConfirmed: z.literal(true),
    checks: DirectorSceneReviewChecks,
  })
  .strict();
export type DirectorSceneReviewInput = z.infer<typeof DirectorSceneReviewInput>;

export const DirectorSceneReview = z
  .object({
    version: z.literal(1),
    fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    exportId: z.string(),
    exportOutputKey: z.string(),
    reviewedAt: z.string().datetime(),
    reviewedBy: z.string(),
    checks: DirectorSceneReviewChecks,
    status: z.enum(['passed', 'failed']),
    sceneStartMs: z.number().int().nonnegative(),
    targetDurationMs: z.number().int().positive(),
    versions: z.array(z.object({ shotId: z.string(), versionId: z.string() })),
  })
  .strict();
export type DirectorSceneReview = z.infer<typeof DirectorSceneReview>;

export interface DirectorSceneReviewState {
  sceneId: string;
  storyId: string;
  fingerprint: string | null;
  status: 'unreviewed' | 'passed' | 'failed' | 'stale';
  review: DirectorSceneReview | null;
  /** Immutable observations remain readable after a newer review replaces the current badge. */
  history?: DirectorSceneReview[];
  reason?: string;
}

/** Compact current-cut status for project state and export responses. */
export interface DirectorSceneReviewSummary {
  sceneId: string;
  status: DirectorSceneReviewState['status'];
  reviewedExportId?: string;
  reason?: string;
}
export interface DirectorStoryReviewState {
  status: DirectorSceneReviewState['status'];
  scenes: DirectorSceneReviewSummary[];
}
