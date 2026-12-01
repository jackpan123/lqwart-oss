import { z } from 'zod';

import { DirectorClipCreateInput, type DirectorClip } from './director';

/** Full editable state, excluding server identity and ordering. Null means absent. */
export const ClipEditState = DirectorClipCreateInput.transform(
  ({ afterClipId: _, ...state }) => state
);
export type ClipEditState = z.infer<typeof ClipEditState>;
export const DirectorClipEdit = z
  .object({
    changes: z
      .array(
        z.object({
          id: z.string().regex(/^dcl_[a-zA-Z0-9-]{1,80}$/),
          expected: ClipEditState.nullable(),
          next: ClipEditState.nullable(),
        })
      )
      .min(1)
      .max(8),
  })
  .refine(
    ({ changes }) => new Set(changes.map((c) => c.id)).size === changes.length,
    'duplicate clip IDs'
  );
export type DirectorClipEdit = z.infer<typeof DirectorClipEdit>;

export function clipEditState(clip: DirectorClip): ClipEditState {
  return ClipEditState.parse({
    track: clip.trackId.split(':').pop(),
    kind: clip.kind,
    shotId: clip.shotId ?? undefined,
    resourceUrl: clip.resourceUrl ?? undefined,
    resourceType: clip.resourceType ?? undefined,
    timelineStartMs: clip.timelineStartMs,
    durationMs: clip.durationMs ?? undefined,
    sourceInMs: clip.sourceInMs ?? undefined,
    sourceOutMs: clip.sourceOutMs ?? undefined,
    speed: clip.speed,
    volume: clip.volume,
    text: clip.text ?? undefined,
    style: clip.style ?? undefined,
    position: clip.position ?? undefined,
  });
}

export function inverseClipEdit(edit: DirectorClipEdit): DirectorClipEdit {
  return {
    changes: edit.changes.map((c) => ({
      id: c.id,
      expected: c.next,
      next: c.expected,
    })),
  };
}

// Schema parsing gives deterministic key order and strips client-only properties.
export function sameClipEditState(
  a: ClipEditState | null,
  b: ClipEditState | null
): boolean {
  return (
    JSON.stringify(a === null ? null : ClipEditState.parse(a)) ===
    JSON.stringify(b === null ? null : ClipEditState.parse(b))
  );
}
