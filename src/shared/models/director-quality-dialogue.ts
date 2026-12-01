import 'server-only';

import { stableStringify } from '@/platform/kernel/ids';
import type { ExportAudioClip } from '@/platform/render/ffmpeg-plan';
import { and, eq, inArray } from 'drizzle-orm';

import { db } from '@/core/db';
import {
  directorDialogueDocument,
  directorDialogueRevision,
  directorProductionDependency,
  directorProductionRun,
  directorProductionStep,
} from '@/config/db/schema';
import type { DirectorClip } from '@/shared/contracts/director';
import {
  dialoguePerformanceKey,
  type DialogueLine,
} from '@/shared/contracts/director-dialogue';
import type { ProductionOutput } from '@/shared/contracts/director-production-run';
import { directorClipDurationMs } from '@/shared/lib/director-timeline-timing';

export interface DirectorQualityDialogueLine {
  lineId: string;
  shotId: string;
  clipId: string | null;
  currentRevisionId: string | null;
  currentAudioRevisionId: string | null;
  placedRevisionId: string | null;
  placedAudioRevisionId: string | null;
  immutableMatch: boolean;
  sourceMatches: boolean;
  placementCurrent: boolean;
  lipsyncCurrent: boolean;
  selectedLipsyncAudioRevisionId: string | null;
  selectedLipsyncPerformanceKey: string | null;
  /** Frozen placement policy, not a guess from absent captions. */
  subtitlesRequired: boolean;
  audio: ExportAudioClip | null;
}

const audioIdentity = (audio: ExportAudioClip) => ({
  url: audio.url,
  timelineStartMs: audio.timelineStartMs,
  sourceInMs: audio.sourceInMs ?? 0,
  sourceOutMs: audio.sourceOutMs ?? null,
  durationMs: audio.durationMs ?? null,
  speed: audio.speed ?? 1,
  volume: audio.volume,
});

/** Share this policy with the episode export preflight. Only an exact rendered
 * voice window with an explicit frozen false setting is exempt; legacy and
 * required windows still need complete caption coverage. */
export function directorVoiceRequiresCaptions(
  voice: ExportAudioClip,
  dialogue: readonly DirectorQualityDialogueLine[] | undefined
): boolean {
  const identity = stableStringify(audioIdentity(voice));
  const matching = (dialogue ?? []).filter(
    (line) =>
      line.audio && stableStringify(audioIdentity(line.audio)) === identity
  );
  return (
    !matching.length ||
    matching.some((line) => line.subtitlesRequired !== false)
  );
}

/** Only persisted production dialogue has typed provenance. Ordinary imported
 * audio remains reviewable as actual media without invented voice ancestry. */
export async function readDirectorQualityDialogue(
  userId: string,
  storyId: string,
  clips: DirectorClip[],
  selectedShots: {
    shotId: string;
    startMs: number;
    endMs: number;
    metadata: Record<string, unknown> | null;
  }[]
): Promise<DirectorQualityDialogueLine[]> {
  const [document] = await db()
    .select({ lines: directorDialogueDocument.lines })
    .from(directorDialogueDocument)
    .where(
      and(
        eq(directorDialogueDocument.userId, userId),
        eq(directorDialogueDocument.storyId, storyId)
      )
    )
    .limit(1);
  const lines = Array.isArray(document?.lines)
    ? (document.lines as DialogueLine[])
    : [];
  const steps: { id: string; input: unknown; output: unknown }[] = await db()
    .select({
      id: directorProductionStep.id,
      input: directorProductionStep.input,
      output: directorProductionStep.output,
    })
    .from(directorProductionStep)
    .innerJoin(
      directorProductionRun,
      eq(directorProductionRun.id, directorProductionStep.runId)
    )
    .where(
      and(
        eq(directorProductionRun.userId, userId),
        eq(directorProductionRun.storyId, storyId),
        eq(directorProductionStep.stage, 'dialogue_placement')
      )
    );
  const actual = new Map(clips.map((clip) => [clip.id, clip]));
  const placed = steps.flatMap((step) => {
    const output = step.output as ProductionOutput | null;
    const input = step.input as {
      line?: DialogueLine;
      window?: { startMs: number; endMs: number };
      subtitles?: boolean;
    } | null;
    return output?.type === 'placement' &&
      actual.has(output.clipId) &&
      input?.line
      ? [
          {
            id: step.id,
            output,
            input,
            line: input.line,
            clip: actual.get(output.clipId)!,
          },
        ]
      : [];
  });
  const revisionIds = [...new Set(placed.map((step) => step.line.revisionId))];
  const revisions: { id: string; snapshot: unknown }[] = revisionIds.length
    ? await db()
        .select({
          id: directorDialogueRevision.id,
          snapshot: directorDialogueRevision.snapshot,
        })
        .from(directorDialogueRevision)
        .where(
          and(
            eq(directorDialogueRevision.userId, userId),
            eq(directorDialogueRevision.storyId, storyId),
            inArray(directorDialogueRevision.id, revisionIds)
          )
        )
    : [];
  const parents: { downstreamId: string; output: unknown }[] = placed.length
    ? await db()
        .select({
          downstreamId: directorProductionDependency.downstreamId,
          output: directorProductionStep.output,
        })
        .from(directorProductionDependency)
        .innerJoin(
          directorProductionStep,
          eq(directorProductionStep.id, directorProductionDependency.upstreamId)
        )
        .innerJoin(
          directorProductionRun,
          eq(directorProductionRun.id, directorProductionStep.runId)
        )
        .where(
          and(
            eq(directorProductionRun.userId, userId),
            eq(directorProductionRun.storyId, storyId),
            inArray(
              directorProductionDependency.downstreamId,
              placed.map((step) => step.id)
            )
          )
        )
    : [];
  const result: DirectorQualityDialogueLine[] = placed.map((step) => {
    const current = lines.find((line) => line.id === step.line.id);
    const immutable = revisions.find(
      (revision) => revision.id === step.line.revisionId
    );
    const audio = parents
      .map((parent) =>
        parent.downstreamId === step.id
          ? (parent.output as ProductionOutput)
          : null
      )
      .find((output) => output?.type === 'audio');
    const caption = step.output.captionClipId
      ? actual.get(step.output.captionClipId)
      : null;
    const sameCaption =
      current &&
      (current.captionText ?? current.text) ===
        (step.line.captionText ?? step.line.text);
    const captionUpdated =
      current && caption?.text === (current.captionText ?? current.text);
    const offsetUpdated =
      current &&
      step.input.window &&
      step.clip.timelineStartMs ===
        step.input.window.startMs + current.offsetMs;
    const currentShotWindow =
      current &&
      selectedShots.some(
        (shot) =>
          shot.shotId === current.shotId &&
          step.clip.timelineStartMs === shot.startMs + current.offsetMs &&
          step.clip.timelineStartMs + directorClipDurationMs(step.clip, 0) <=
            shot.endMs
      );
    const subtitlesRequired = step.input.subtitles !== false;
    const overlappingShots = selectedShots.filter(
      (shot) =>
        shot.shotId === step.line.shotId &&
        shot.startMs <
          step.clip.timelineStartMs + directorClipDurationMs(step.clip, 0) &&
        shot.endMs > step.clip.timelineStartMs
    );
    const selectedLipSync = overlappingShots[0]?.metadata;
    const selectedLipsyncAudioRevisionId =
      typeof selectedLipSync?.directorDialogueAudioRevisionId === 'string'
        ? selectedLipSync.directorDialogueAudioRevisionId
        : null;
    const selectedLipsyncPerformanceKey =
      typeof selectedLipSync?.directorDialoguePerformanceKey === 'string'
        ? selectedLipSync.directorDialoguePerformanceKey
        : null;
    return {
      lineId: step.line.id,
      shotId: step.line.shotId,
      clipId: step.clip.id,
      currentRevisionId: current?.revisionId ?? null,
      currentAudioRevisionId: current?.audioRevisionId ?? null,
      placedRevisionId: step.line.revisionId,
      placedAudioRevisionId: step.line.audioRevisionId,
      immutableMatch: Boolean(
        immutable &&
          stableStringify(immutable.snapshot) === stableStringify(step.line)
      ),
      sourceMatches:
        audio?.type === 'audio' && audio.url === step.clip.resourceUrl,
      placementCurrent: Boolean(
        current &&
          current.shotId === step.line.shotId &&
          currentShotWindow &&
          (!subtitlesRequired || sameCaption || captionUpdated) &&
          (current.offsetMs === step.line.offsetMs || offsetUpdated)
      ),
      // A changed requirement must be explicitly reworked; audio changes are
      // independently caught above and never invalidate visual ShotSpec IDs.
      lipsyncCurrent: Boolean(
        current &&
          current.lipsync === step.line.lipsync &&
          (!current.lipsync ||
            (overlappingShots.length > 0 &&
              overlappingShots.every(
                (shot) =>
                  shot.metadata?.directorDialogueLineId === current.id &&
                  shot.metadata?.directorDialogueAudioRevisionId ===
                    current.audioRevisionId &&
                  shot.metadata?.directorDialoguePerformanceKey ===
                    dialoguePerformanceKey(current)
              )))
      ),
      selectedLipsyncAudioRevisionId,
      selectedLipsyncPerformanceKey,
      subtitlesRequired,
      audio: step.clip.resourceUrl
        ? {
            url: step.clip.resourceUrl,
            timelineStartMs: step.clip.timelineStartMs,
            sourceInMs: step.clip.sourceInMs ?? 0,
            sourceOutMs: step.clip.sourceOutMs,
            durationMs: step.clip.durationMs,
            speed: step.clip.speed,
            volume: step.clip.volume,
          }
        : null,
    };
  });
  for (const line of lines) {
    if (
      !selectedShots.some((shot) => shot.shotId === line.shotId) ||
      placed.some((step) => step.line.id === line.id)
    )
      continue;
    result.push({
      lineId: line.id,
      shotId: line.shotId,
      clipId: null,
      currentRevisionId: line.revisionId,
      currentAudioRevisionId: line.audioRevisionId,
      placedRevisionId: null,
      placedAudioRevisionId: null,
      immutableMatch: false,
      sourceMatches: false,
      placementCurrent: false,
      lipsyncCurrent: false,
      selectedLipsyncAudioRevisionId: null,
      selectedLipsyncPerformanceKey: null,
      subtitlesRequired: true,
      audio: null,
    });
  }
  return result.sort(
    (a, b) =>
      a.lineId.localeCompare(b.lineId) ||
      (a.clipId ?? '').localeCompare(b.clipId ?? '')
  );
}
