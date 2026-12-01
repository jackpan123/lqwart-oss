import { z } from 'zod';

/** Original synthesized ambience; no downloaded/licensed music or provider fee. */
export const DirectorSoundDesign = z
  .object({
    ambience: z.enum(['city', 'car', 'room', 'wind']),
    volume: z.number().min(0).max(0.08).default(0.015),
  })
  .strict();
export type DirectorSoundDesign = z.infer<typeof DirectorSoundDesign>;
export type ExportSoundBed = DirectorSoundDesign & {
  timelineStartMs: number;
  durationMs: number;
};
