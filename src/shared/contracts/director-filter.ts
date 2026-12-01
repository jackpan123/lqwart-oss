import { z } from 'zod';

import catalogJson from '@/shared/data/director-filters.json';

/** One LUT filter preset. The bundled catalog is empty; deployments add their own. */
export type DirectorFilterPreset = {
  id: string;
  /** Chinese display name. */
  name: string;
  /** English display name. */
  nameEn: string;
  intensity: number;
  /** URL of the LUT JSON (see src/shared/lib/director-lut.ts). */
  lutUrl: string;
  coverUrl: string;
  /** LUT cube edge length. */
  size: number;
};

const catalog = catalogJson as readonly DirectorFilterPreset[];
export const DIRECTOR_FILTERS: readonly DirectorFilterPreset[] = catalog;
export const DirectorFilter = z
  .object({
    id: z
      .string()
      .refine((id) => catalog.some((f) => f.id === id), 'Unknown filter'),
    intensity: z.number().min(0).max(1),
  })
  .strict();
export type DirectorFilter = z.infer<typeof DirectorFilter>;
export function directorFilter(style: unknown): DirectorFilter | null {
  const result = DirectorFilter.safeParse(
    (style as { filter?: unknown } | null)?.filter
  );
  return result.success ? result.data : null;
}
export function filterPreset(id: string) {
  const preset = catalog.find((f) => f.id === id);
  if (!preset) throw new Error('Unknown filter');
  return preset;
}
export function filterName(id: string, locale = 'zh'): string {
  const preset = filterPreset(id);
  return locale.startsWith('zh') ? preset.name : preset.nameEn;
}
