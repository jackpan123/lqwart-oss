import { z } from 'zod';

/** Planned continuity, never a claim of visual verification. */
export const ContinuityFacts = z
  .array(
    z
      .object({
        key: z.string().trim().min(1).max(120),
        value: z.string().trim().min(1).max(600),
      })
      .strict()
  )
  .max(30)
  .superRefine((facts, ctx) => {
    if (new Set(facts.map((f) => f.key)).size !== facts.length)
      ctx.addIssue({
        code: 'custom',
        message: 'Continuity keys must be unique.',
      });
  });
export type ContinuityFact = z.infer<typeof ContinuityFacts>[number];
export const SceneContinuity = z
  .object({
    lockedFacts: ContinuityFacts,
    reviewedViewUrls: z.array(z.string().url()).max(40),
  })
  .strict();
export type SceneContinuity = z.infer<typeof SceneContinuity>;
export const SegmentContinuity = z
  .object({
    opening: ContinuityFacts,
    closing: ContinuityFacts,
    breakReason: z.string().trim().min(1).max(600).optional(),
  })
  .strict();
export type SegmentContinuity = z.infer<typeof SegmentContinuity>;
