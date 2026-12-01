import 'server-only';

import { createHash } from 'node:crypto';

import type {
  DirectorPlannedSegment,
  DirectorScenePlanInput,
} from '@/shared/contracts/director-scene-plan';
import { conflictingCharacterAppearance } from '@/shared/lib/director-character-identity';
import { segmentContinuityContext } from '@/shared/lib/director-continuity';
import { selectSegmentTargets } from '@/shared/lib/director-generation-scope';

import {
  getDirectorBoard,
  reconcileDirectorGenerations,
} from './director-board';
import type { DirectorSpendQuoteItemInput } from './director-spend-quote';

export function segmentFingerprint(
  segment: DirectorPlannedSegment,
  plan?: DirectorScenePlanInput,
  shotId?: string
): string {
  const context =
    plan && shotId
      ? {
          continuity: segmentContinuityContext(plan, shotId).header,
          reviewedViewUrls: plan.continuity?.reviewedViewUrls ?? [],
        }
      : null;
  return createHash('sha256')
    .update(JSON.stringify({ segment, context }))
    .digest('hex');
}

/** IDs, lengths, current versions and content come from the board, never the LLM. */
export async function prepareSegmentQuote(
  userId: string,
  storyId: string,
  items: DirectorSpendQuoteItemInput[],
  request: string
) {
  const running = await reconcileDirectorGenerations(userId, storyId);
  const board = await getDirectorBoard(userId, storyId);
  if (!board) return { ok: false as const, message: 'Story not found.' };
  const plan = board.story.storyboardPlan;
  if (plan?.mode !== 'multi_ref')
    return { ok: true as const, items, skipped: [] };
  const videoItems = items.filter(
    (item) =>
      item.canonicalModelId === plan.videoModelSlug ||
      ['ref2v', 't2v', 'i2v'].includes(
        item.capability?.split('.').pop() ?? ''
      ) ||
      item.tool === 'generate_video'
  );
  if (!videoItems.length) return { ok: true as const, items, skipped: [] };
  const targets = board.scenes
    .flatMap((scene, sceneIndex) =>
      scene.productionPlan?.mode === 'multi_ref'
        ? [...scene.productionPlan.shots]
            .sort((a, b) => a.startMs - b.startMs)
            .flatMap((row) => {
              const shot = scene.shots.find((shot) => shot.id === row.shotId);
              if (!shot || !row.segment) return [];
              return [
                {
                  shotId: shot.id,
                  number: 0,
                  sceneNumber: sceneIndex + 1,
                  duration: row.segment.durationSec,
                  hasVideo: shot.versions.some(
                    (version) => version.type === 'video'
                  ),
                  versionIds: shot.versions
                    .filter((version) => version.type === 'video')
                    .map((version) => version.id)
                    .sort(),
                  segment: row.segment,
                  scenePlan: scene.productionPlan!,
                },
              ];
            })
        : []
    )
    .map((target, index) => ({ ...target, number: index + 1 }));
  const proposedIds: string[] = [];
  for (const item of videoItems) {
    const data = item.input as { shotId?: string } | undefined;
    const number = /(?:分镜|storyboard|segment)\s*(\d+)/i.exec(item.label)?.[1];
    const target = targets.find((target) =>
      data?.shotId
        ? target.shotId === data.shotId
        : target.number === Number(number)
    );
    if (!target)
      return {
        ok: false as const,
        message:
          'Each video quote needs a valid segment shotId in input. Read the board and quote its actual segments.',
      };
    proposedIds.push(target.shotId);
  }
  const selection = selectSegmentTargets(targets, proposedIds, request);
  const activeIds = new Set(running?.active.map((job) => job.shotId) ?? []);
  if (
    selection.selected.some((target) => activeIds.has(target.shotId)) ||
    (selection.scope.mode === 'first' && activeIds.size > 0)
  )
    return {
      ok: false as const,
      message:
        'A requested segment already has a generation in progress. Wait for its result; do not create another quote or job for it.',
    };
  if (
    selection.scope.numbers.some(
      (number) => !targets.some((target) => target.number === number)
    ) ||
    selection.scope.scenes.some(
      (number) => !targets.some((target) => target.sceneNumber === number)
    )
  )
    return {
      ok: false as const,
      message:
        'A requested segment is not on this board. Ask the user to choose existing segments; do not substitute or widen the selection.',
    };
  if (!selection.selected.length)
    return {
      ok: false as const,
      message: selection.scope.deniesGeneration
        ? 'The user has stopped or postponed generation. Do not create a quote or submit jobs.'
        : 'No unfinished segments are selected. Reuse existing videos; no quote or charge was created. Ask which unfinished segment to generate, or whether the user explicitly wants a reshoot.',
    };
  const resolved = selection.selected.map(
    (selected) => targets.find((target) => target.shotId === selected.shotId)!
  );
  if (resolved.some((target) => !target.segment.videoPrompt))
    return {
      ok: false as const,
      message:
        'Write the requested segments’ video prompts before quoting them.',
    };
  if (
    resolved.some(
      (target) =>
        target.segment.referenceImages?.some(
          (image) => image.role === 'character'
        ) && conflictingCharacterAppearance(target.segment.videoPrompt ?? '')
    )
  )
    return {
      ok: false as const,
      message:
        'A requested segment redefines character appearance instead of using its approved reference images. Remove conflicting face/hair/wardrobe descriptions, preserving the actions and dialogue, before quoting. Nothing was charged.',
    };
  const continuityErrors = resolved.flatMap(
    (target) => segmentContinuityContext(target.scenePlan, target.shotId).errors
  );
  if (continuityErrors.length)
    return { ok: false as const, message: continuityErrors.join(' ') };
  return {
    ok: true as const,
    skipped: selection.skipped.map((target) => target.number),
    items: [
      ...items.filter((item) => !videoItems.includes(item)),
      ...resolved.map((target) => ({
        label: `分镜 ${target.number} · ${target.duration} 秒${target.hasVideo ? '（重拍）' : ''}`,
        canonicalModelId: plan.videoModelSlug,
        capability: 'video.ref2v',
        tool: 'create-video',
        input: {
          generateAudio: Boolean(
            (
              videoItems[proposedIds.indexOf(target.shotId)]?.input as
                | { generateAudio?: boolean }
                | undefined
            )?.generateAudio
          ),
          duration: target.duration,
          resolution: plan.resolution,
          shotId: target.shotId,
          directorSegment: {
            shotId: target.shotId,
            versionIds: target.versionIds,
            fingerprint: segmentFingerprint(
              target.segment,
              target.scenePlan,
              target.shotId
            ),
            aspectRatio: board.story.aspectRatio,
          },
        },
      })),
    ],
  };
}
