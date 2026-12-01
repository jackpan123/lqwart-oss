/** Owner's quality-first defaults, versioned centrally rather than by price or
 * catalog order. Updating a default affects new work, never frozen productions.
 * These are product choices, not claims of a universal model benchmark. */
export const DIRECTOR_MODEL_POLICY = {
  revision: '2026-10-20',
  image: 'seedream-5.0-pro',
  video: 'seedance-2.5',
} as const;

export function directorDefaultModel<T extends { slug: string }>(
  models: readonly T[],
  kind: 'image' | 'video'
): T | undefined {
  // Unavailability must be visible; never silently fall back to a cheaper tier.
  return models.find((model) => model.slug === DIRECTOR_MODEL_POLICY[kind]);
}
