import { z } from 'zod';

import { ProductionAutoReview } from './director-auto-review';
import { DIRECTOR_MODEL_POLICY } from './director-model-policy';

export const ProductionStart = z
  .object({
    requestKey: z.string().min(8).max(100),
    shotIds: z.array(z.string().min(1)).min(1).max(200),
    imageModelSlug: z
      .string()
      .min(1)
      .max(100)
      .default(DIRECTOR_MODEL_POLICY.image),
    videoModelSlug: z
      .string()
      .min(1)
      .max(100)
      .default(DIRECTOR_MODEL_POLICY.video),
    resolution: z.string().min(1).max(30),
    budgetLimit: z.number().int().min(1).max(100000).optional(),
    autoReview: ProductionAutoReview.optional(),
    reuseSelected: z.boolean().optional(),
    maxCandidates: z.number().int().min(1).max(5).optional(),
    media: z
      .object({
        dialogueRevision: z.number().int().nonnegative(),
        lipsyncModelSlug: z.string().min(1).max(100),
        subtitles: z.boolean(),
        shotEditDurationsMs: z
          .record(z.string(), z.number().int().min(500).max(60000))
          .optional(),
        endCard: z
          .object({
            text: z.string().trim().min(1).max(200),
            durationMs: z.number().int().min(500).max(10000),
          })
          .strict()
          .optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
export type ProductionStart = z.infer<typeof ProductionStart>;
export const PRODUCTION_ACTIVE = [
  'running',
  'waiting_review',
  'paused',
] as const;
export type ProductionStage =
  | 'frame'
  | 'frame_review'
  | 'video'
  | 'video_review'
  | 'dialogue'
  | 'dialogue_review'
  | 'schedule'
  | 'dialogue_placement'
  | 'lipsync'
  | 'lipsync_review'
  | 'composition'
  | 'preview'
  | 'quality_review'
  | 'final_export';
export type ProductionOutput =
  | {
      type: 'schedule';
      shots: Array<{ shotId: string; startMs: number; endMs: number }>;
    }
  | { type: 'shot_version'; versionId: string; url: string }
  | {
      type: 'audio';
      assetId: string;
      jobId: string;
      url: string;
      durationMs: number | null;
    }
  | {
      type: 'placement';
      clipId: string;
      captionClipId: string | null;
      startMs: number;
      endMs: number;
    }
  | { type: 'composition'; clipIds: string[] }
  | {
      type: 'export';
      exportId: string;
      purpose: 'preview' | 'final';
      fingerprint: string;
    }
  | { type: 'quality'; fingerprint: string; reviewIds: string[] };
export interface ProductionSubject {
  type: 'shot' | 'dialogue_line' | 'story';
  id: string;
  revision: string;
}
export const FrameCrop = z
  .object({
    sourceVersionId: z.string().min(1),
    assetId: z.string().min(1),
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    scale: z.number().min(0.2).max(1),
  })
  .strict()
  .refine(
    (v) => v.x + v.scale <= 1.000001 && v.y + v.scale <= 1.000001,
    'Crop must stay inside the source image'
  );
export const ProductionRework = z
  .object({
    runId: z.string().min(1),
    stepId: z.string().min(1),
    requestKey: z.string().min(8).max(100),
    scope: z.enum([
      'frame',
      'frame_review',
      'video_review',
      'video_review_retry',
      'video',
      'dialogue',
      'lipsync',
      'captions',
      'export',
    ]),
    reason: z.string().trim().min(1).max(2000),
    budgetLimit: z.number().int().min(1).max(100000).optional(),
    allowAdditionalCandidate: z.boolean().optional(),
    imageModelSlug: z.string().trim().min(1).max(100).optional(),
    frameCrop: FrameCrop.optional(),
    frameRepairVersionId: z.string().min(1).optional(),
  })
  .strict();
export type ProductionRework = z.infer<typeof ProductionRework>;
export interface ProductionSnapshot {
  run: {
    id: string;
    status: string;
    budgetLimit: number;
    committedCredits: number;
    fundingMode?: 'balance' | 'capped';
    awaitingCredits?: boolean;
    error: string | null;
    lastSeq: number;
    reviewBudgetUsd?: number;
    autoReworksPerStage?: number;
    reviewCommittedUsd?: number;
  };
  steps: Array<{
    id: string;
    shotId: string | null;
    subject: ProductionSubject;
    output: ProductionOutput | null;
    stage: string;
    status: string;
    candidateNo: number;
    jobId: string | null;
    resultVersionId: string | null;
    resultUrl: string | null;
    error: string | null;
  }>;
  events: Array<{ seq: number; kind: string; payload: unknown }>;
}
