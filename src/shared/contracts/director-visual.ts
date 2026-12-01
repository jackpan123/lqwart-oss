import { z } from 'zod';

/** Percent of the output canvas; rotation is clockwise about the picture centre. */
export const DirectorVisualTransform = z.object({
  width: z.number().finite().min(1).max(200).default(100),
  x: z.number().finite().min(0).max(100).default(50),
  y: z.number().finite().min(0).max(100).default(50),
  rotation: z.number().finite().min(-360).max(360).default(0),
});
export type DirectorVisualTransform = z.infer<typeof DirectorVisualTransform>;
export function directorVisualTransform(
  style: { visual?: unknown } | null | undefined
): DirectorVisualTransform {
  const parsed = DirectorVisualTransform.safeParse(style?.visual ?? {});
  return parsed.success
    ? parsed.data
    : { width: 100, x: 50, y: 50, rotation: 0 };
}
export function directorPictureStyle(visual: DirectorVisualTransform) {
  return {
    position: 'absolute' as const,
    width: '100%',
    height: '100%',
    left: `${visual.x}%`,
    top: `${visual.y}%`,
    transform: `translate(-50%, -50%) rotate(${visual.rotation}deg) scale(${visual.width / 100})`,
    transformOrigin: 'center',
    objectFit: 'contain' as const,
  };
}

/** The parent is a size container, so portrait and fullscreen previews use the
 * same output canvas rather than stretching transforms to the available panel. */
export function directorCanvasStyle(aspectRatio?: string | null) {
  const [w, h] = (aspectRatio ?? '16:9').split(':').map(Number);
  const ratio = Number.isFinite(w / h) && w > 0 && h > 0 ? w / h : 16 / 9;
  return {
    width: `min(100cqw, ${100 * ratio}cqh)`,
    height: `min(100cqh, ${100 / ratio}cqw)`,
  };
}

/** Omit neutral settings so older render snapshots and review hashes remain
 * valid when the picture itself has not changed. */
export function directorExportVisual(
  style: { visual?: unknown } | null | undefined
): { visual?: DirectorVisualTransform } {
  const visual = directorVisualTransform(style);
  return visual.width === 100 &&
    visual.x === 50 &&
    visual.y === 50 &&
    visual.rotation === 0
    ? {}
    : { visual };
}
