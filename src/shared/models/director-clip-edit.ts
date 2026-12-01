import 'server-only';

import { and, eq, inArray, isNull } from 'drizzle-orm';

import { db } from '@/core/db';
import {
  directorClip,
  directorProductionRun,
  directorShot,
  directorStory,
} from '@/config/db/schema';
import type { DirectorClip } from '@/shared/contracts/director';
import {
  clipEditState,
  DirectorClipEdit,
  sameClipEditState,
} from '@/shared/contracts/director-clip-edit';

import { createDirectorClip, DIRECTOR_CLIP_MAX } from './director-clip';

/** One atomic, optimistic edit for split/detach and their inverse. No media jobs. */
export async function applyDirectorClipEdit(
  userId: string,
  storyId: string,
  input: DirectorClipEdit
): Promise<boolean> {
  const edit = DirectorClipEdit.parse(input);
  return db().transaction(async (tx: any) => {
    const [story] = await tx
      .select({ id: directorStory.id })
      .from(directorStory)
      .where(
        and(
          eq(directorStory.id, storyId),
          eq(directorStory.userId, userId),
          isNull(directorStory.deletedAt)
        )
      )
      .for('update');
    if (!story) return false;
    const active = await tx
      .select({ id: directorProductionRun.id })
      .from(directorProductionRun)
      .where(
        and(
          eq(directorProductionRun.storyId, storyId),
          inArray(directorProductionRun.status, [
            'running',
            'waiting_review',
            'paused',
          ])
        )
      )
      .limit(1);
    if (active.length) return false;
    // Include soft-deleted rows for undo/redo. Lock all targets before comparing.
    const rows = await tx
      .select()
      .from(directorClip)
      .where(
        inArray(
          directorClip.id,
          edit.changes.map((c) => c.id)
        )
      )
      .for('update');
    if (rows.some((r: any) => r.userId !== userId || r.storyId !== storyId))
      return false;
    const states = edit.changes.map((c) => {
      const row = rows.find((r: any) => r.id === c.id);
      return row && !row.deletedAt
        ? clipEditState({ ...row, order: row.sortOrder } as DirectorClip)
        : null;
    });
    // A lost response can be retried with the same IDs without duplicating clips.
    if (edit.changes.every((c, i) => sameClipEditState(states[i], c.next)))
      return true;
    if (!edit.changes.every((c, i) => sameClipEditState(states[i], c.expected)))
      return false;
    const all = await tx
      .select({ id: directorClip.id })
      .from(directorClip)
      .where(
        and(eq(directorClip.storyId, storyId), isNull(directorClip.deletedAt))
      );
    const count =
      all.length +
      edit.changes.reduce(
        (n, c, i) => n + Number(c.next !== null) - Number(states[i] !== null),
        0
      );
    if (count > DIRECTOR_CLIP_MAX) return false;
    for (const change of edit.changes) {
      if (change.next?.shotId) {
        const [shot] = await tx
          .select({ id: directorShot.id })
          .from(directorShot)
          .where(
            and(
              eq(directorShot.id, change.next.shotId),
              eq(directorShot.storyId, storyId),
              eq(directorShot.userId, userId),
              isNull(directorShot.deletedAt)
            )
          );
        if (!shot) return false;
      }
    }
    for (const change of edit.changes) {
      const row = rows.find((r: any) => r.id === change.id);
      const state = change.next;
      if (!state) {
        if (row)
          await tx
            .update(directorClip)
            .set({ deletedAt: new Date(), updatedAt: new Date() })
            .where(eq(directorClip.id, change.id));
      } else if (!row) {
        const id = await createDirectorClip(userId, storyId, state, {
          database: tx,
          clipId: change.id,
        });
        if (!id) throw new Error('atomic clip creation failed');
      } else {
        await tx
          .update(directorClip)
          .set({
            trackId: `${storyId}:${state.track}`,
            kind: state.kind,
            shotId: state.shotId ?? null,
            resourceUrl: state.resourceUrl ?? null,
            resourceType: state.resourceType ?? null,
            timelineStartMs: state.timelineStartMs,
            durationMs: state.durationMs ?? null,
            sourceInMs: state.sourceInMs ?? null,
            sourceOutMs: state.sourceOutMs ?? null,
            speed: state.speed,
            volume: state.volume,
            text: state.text ?? null,
            style: state.style ?? null,
            position: state.position ?? null,
            deletedAt: null,
            updatedAt: new Date(),
          })
          .where(eq(directorClip.id, change.id));
      }
    }
    return true;
  });
}
