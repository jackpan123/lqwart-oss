import { z } from 'zod';

import { chooseProductionResolution } from '@/shared/models/video-resolution';

export const DIRECTOR_PRODUCTION_RESOLUTIONS = [
  '480p',
  '720p',
  '768p',
  '1080p',
] as const;
export type DirectorProductionResolution =
  (typeof DIRECTOR_PRODUCTION_RESOLUTIONS)[number];

/** Execution preferences live on the session, never inside the creative brief. */
export const DirectorProductionInput = z
  .object({
    videoModelSlug: z.string().trim().min(1).max(100),
    /**
     * Product tokens are lowercase (`768p`); the catalogue/adapter owns the
     * provider spelling (`768P`). 768p is included because MiniMax-H3 native
     * 768 is a first-class production tier, not a 720 alias.
     */
    resolution: z.enum(DIRECTOR_PRODUCTION_RESOLUTIONS).default('720p'),
    dialogue: z.boolean().default(true),
    subtitles: z.boolean().default(true),
    lipSync: z.boolean().default(true),
    music: z.boolean().default(false),
    creditLimit: z.number().int().min(500).max(100000).nullable().default(null),
  })
  .strict();
export type DirectorProductionInput = z.infer<typeof DirectorProductionInput>;

/**
 * Select a production resolution for a model without drifting to its endpoint
 * default (H3's old default was 2K) or to a fake 720. Returns the product
 * token, which is the only form persisted in Director settings.
 */
export function directorProductionResolutionFor(
  modelResolutions: readonly string[],
  desired?: string
): DirectorProductionResolution {
  const allowed = modelResolutions.filter((resolution) =>
    (DIRECTOR_PRODUCTION_RESOLUTIONS as readonly string[]).includes(
      resolution.toLowerCase()
    )
  );
  const chosen = chooseProductionResolution(allowed, desired);
  return (chosen?.toLowerCase() ?? '720p') as DirectorProductionResolution;
}

export const DirectorProductionSettings = DirectorProductionInput.extend({
  /** Server timestamp; grants and continuation turns do not reset spending. */
  budgetStartedAt: z.string().datetime().nullable(),
});
export type DirectorProductionSettings = z.infer<
  typeof DirectorProductionSettings
>;
