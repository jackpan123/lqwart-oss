import { z } from 'zod';

/** Current selection plus the reason a generated version was kept as a candidate. */
export const DirectorResultPlacement = z.object({
  active: z.boolean(),
  placement: z.enum(['active', 'candidate']),
  activationReason: z.enum([
    'activated',
    'playback_review_protected',
    'review_changed',
    'source_changed_or_newer_result',
    'not_selected',
  ]),
});
export type DirectorResultPlacement = z.infer<typeof DirectorResultPlacement>;
