import { z } from 'zod';

import type { DirectorExportInput } from './director';

export const DirectorQualityVerdict = z.enum(['pass', 'fail', 'unknown']);
export const DirectorQualityObservation = z
  .object({
    result: DirectorQualityVerdict,
    notes: z.string().trim().min(1).max(2000),
  })
  .strict();
export const DirectorQualityManualChecks = z
  .object({
    identity: DirectorQualityObservation,
    wardrobe: DirectorQualityObservation,
    sceneProps: DirectorQualityObservation,
    action: DirectorQualityObservation,
    speaker: DirectorQualityObservation,
    voice: DirectorQualityObservation,
    lipSync: DirectorQualityObservation,
    subtitles: DirectorQualityObservation,
  })
  .strict();
export type DirectorQualityManualChecks = z.infer<
  typeof DirectorQualityManualChecks
>;

export const DirectorQualityShotObservation = z
  .object({
    /** Stable timeline subject; optional only for old single-clip shot reviews. */
    clipId: z.string().min(1).max(200).optional(),
    shotId: z.string().min(1).max(120).nullable(),
    versionId: z.string().min(1).max(120).nullable(),
    /** Absolute times in the reviewed preview, in first/middle/last order. */
    checkpointsMs: z.tuple([
      z.number().int().nonnegative(),
      z.number().int().nonnegative(),
      z.number().int().nonnegative(),
    ]),
    /** Human playback only; model reviews explicitly retain false. */
    fullPlaybackConfirmed: z.boolean(),
    checks: DirectorQualityManualChecks,
  })
  .strict();
export const DirectorQualityModelEvidence = z
  .object({
    sourceOutputKey: z.string().min(1).max(1000),
    sourceSha256: z.string().regex(/^[a-f0-9]{64}$/),
    durationMs: z.number().int().positive(),
    videoFrameCount: z.number().int().positive(),
    reviewedFrameCount: z.number().int().positive(),
    fullAudioReviewed: z.literal(true),
    reports: z
      .array(
        z
          .object({
            model: z.string().min(1).max(200),
            requestId: z.string().min(1).max(200),
            receiptUrl: z.string().url().startsWith('https://'),
            receiptSha256: z.string().regex(/^[a-f0-9]{64}$/),
            verdict: DirectorQualityVerdict,
          })
          .strict()
      )
      .min(2)
      .max(10),
  })
  .strict();

export const DirectorQualityReviewInput = z
  .object({
    exportId: z.string().min(1).max(120),
    expectedFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    playbackConfirmed: z.boolean(),
    reviewMethod: z.enum(['human_playback', 'model_audio_video']).optional(),
    modelEvidence: DirectorQualityModelEvidence.optional(),
    shots: z.array(DirectorQualityShotObservation).min(1).max(500),
  })
  .strict()
  .superRefine((value, ctx) => {
    const model = value.reviewMethod === 'model_audio_video';
    const valid = model
      ? !value.playbackConfirmed &&
        value.shots.every((s) => !s.fullPlaybackConfirmed) &&
        value.modelEvidence &&
        value.modelEvidence.reviewedFrameCount ===
          value.modelEvidence.videoFrameCount &&
        new Set(value.modelEvidence.reports.map((r) => r.model)).size >= 2 &&
        new Set(value.modelEvidence.reports.map((r) => r.requestId)).size ===
          value.modelEvidence.reports.length
      : value.playbackConfirmed &&
        value.shots.every((s) => s.fullPlaybackConfirmed) &&
        !value.modelEvidence;
    if (!valid)
      ctx.addIssue({
        code: 'custom',
        message:
          'Provide human playback confirmation, or distinct model reports covering every decoded frame and the complete audio without claiming human playback.',
      });
  });
export type DirectorQualityReviewInput = z.infer<
  typeof DirectorQualityReviewInput
>;

export const DirectorQualityTechnicalCheck = z
  .object({
    id: z.string(),
    result: DirectorQualityVerdict,
    notes: z.string(),
    timeMs: z.number().nonnegative().optional(),
  })
  .strict();

export const DirectorQualityReview = z
  .object({
    version: z.literal(2),
    id: z.string(),
    storyId: z.string(),
    fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    exportId: z.string(),
    exportOutputKey: z.string(),
    reviewedAt: z.string().datetime(),
    reviewedBy: z.string(),
    reviewMethod: z.enum(['human_playback', 'model_audio_video']).optional(),
    modelEvidence: DirectorQualityModelEvidence.optional(),
    status: z.enum(['passed', 'failed', 'unknown']),
    technical: z.array(DirectorQualityTechnicalCheck),
    shots: z.array(DirectorQualityShotObservation),
  })
  .strict();
export type DirectorQualityReview = z.infer<typeof DirectorQualityReview>;

export interface DirectorQualityShotWindow {
  clipId: string;
  shotId: string | null;
  versionId: string | null;
  startMs: number;
  endMs: number;
}
export interface DirectorQualityState {
  storyId: string;
  exportId: string | null;
  fingerprint: string | null;
  status: 'unreviewed' | 'passed' | 'failed' | 'unknown' | 'stale';
  current: boolean;
  technical: z.infer<typeof DirectorQualityTechnicalCheck>[];
  shots: DirectorQualityShotWindow[];
  review: DirectorQualityReview | null;
  history: DirectorQualityReview[];
  finalGate: { allowed: boolean; reasons: string[] };
  renderSettings?: Pick<
    DirectorExportInput,
    | 'resolution'
    | 'fps'
    | 'aspectRatio'
    | 'endCard'
    | 'nextEpisodeTeaser'
    | 'fileFormat'
  >;
  reason?: string;
}
