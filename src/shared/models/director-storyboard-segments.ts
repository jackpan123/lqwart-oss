/**
 * 多图参考分镜段(LQW-326,LQW-324 子步骤 2/3;ADR 0011)。
 *
 * 生成单位从「1 镜 = 1 首帧 = 1 视频」改成「分镜段」:一段 = 一个看板镜头行
 * (标题「分镜 N」,全片连续编号)= 一条多镜头视频。段内镜头(景别 / 运镜 /
 * 画面与站位 / 台词 / 音效)、段视频提示词与时长写进场景计划条目的 `segment`
 * (director_scene.production_plan,mode = multi_ref),不建段表。
 *
 * 写面纪律:
 * - 只复用场景里无版本、无镜头规格的空镜头,不够才新建;多出来的空镜头(不在
 *   时间线上)软删。场景里已有带版本 / 规格的镜头时,只允许「段数不变的原位改写」
 *   (改段内容 / 提示词后重拍),不增删镜头 —— 不删有版本或在时间线上的镜头。
 * - 计划先过 saveDirectorScenePlan 的全套校验(归属、地点/角色锚点、时序连续、
 *   时长合计),失败就撤掉本次新建的空镜头,看板保持原样。
 * - 参考图由服务端按锚点解析(checkDirectorScenePlan 写入 segment.referenceImages),
 *   不收 LLM 给的 URL。
 *
 * 本模块不付费、不受理作业;出片在 generate_video 的多图参考分支。
 */
import 'server-only';

import { and, eq, inArray, isNull } from 'drizzle-orm';

import { db } from '@/core/db';
import { directorClip } from '@/config/db/schema';
import type { SegmentContinuity } from '@/shared/contracts/director-continuity';
import type {
  DirectorPlannedShot,
  DirectorScenePlanInput,
  DirectorScenePlanIssue,
  DirectorSegmentCut,
} from '@/shared/contracts/director-scene-plan';
import { conflictingCharacterAppearance } from '@/shared/lib/director-character-identity';

import { listStoryEntities } from './creative-entity';
import {
  createDirectorShot,
  getDirectorBoard,
  patchDirectorShot,
  softDeleteDirectorShot,
} from './director-board';
import { saveDirectorScenePlan } from './director-scene-plan';

/* 映射头是纯函数,搬到契约层供画布编辑器(客户端)复用;服务端照旧从这里取。 */
export { segmentVideoReferences } from '@/shared/contracts/director-scene-plan';

/** 一段的入参(LLM 侧形状;参考图不在这里,服务端解析)。 */
export interface StoryboardSegmentInput {
  durationSec: number;
  continuity?: SegmentContinuity;
  /** 本段出场角色锚点,顺序即参考图顺序(@图2 起)。 */
  characterAnchorIds: string[];
  cuts: DirectorSegmentCut[];
  stateChange?: string;
  spaceAndLight?: string;
  localConstraints?: string;
  videoPrompt?: string;
}

/** 分镜段所用模型的参考能力(来自视频池条目的 reference)。 */
export interface SegmentModelReference {
  name: string;
  maxImages: number;
  durations: number[];
}

export type SetStoryboardSegmentsResult =
  | {
      ok: false;
      error: string;
      message: string;
      issues?: DirectorScenePlanIssue[];
    }
  | {
      ok: true;
      sceneId: string;
      segments: {
        title: string;
        shotId: string;
        durationSec: number;
        cuts: number;
        hasVideoPrompt: boolean;
      }[];
      totalDurationSec: number;
      warnings: DirectorScenePlanIssue[];
    };

export function storyboardSegmentTitle(index: number): string {
  return `分镜 ${index}`;
}

const reject = (error: string, message: string) => ({
  ok: false as const,
  error,
  message,
});

const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

/** 段 → 场景计划条目(多图参考下逐镜字段只作占位说明,段内容才是出片依据)。 */
function plannedSegmentShot(
  shotId: string,
  segment: StoryboardSegmentInput,
  startMs: number
): DirectorPlannedShot {
  const cuts = segment.cuts.map((cut, i) => ({ ...cut, index: i + 1 }));
  return {
    shotId,
    purpose: cuts.some((cut) => cut.line) ? 'onscreen_dialogue' : 'insert',
    startMs,
    endMs: startMs + segment.durationSec * 1000,
    dialogueClipIds: [],
    referenceVersionIds: [],
    characters: [...new Set(segment.characterAnchorIds)].map((anchorId) => ({
      anchorId,
      appearance: 'As in the character reference image.',
      pose: 'other' as const,
      position: 'As described in the segment cuts.',
      eyeline: 'As described in the segment cuts.',
    })),
    entryAction: clip(cuts[0].action, 600),
    exitAction: clip(cuts[cuts.length - 1].action, 600),
    segment: {
      cuts,
      ...(segment.continuity ? { continuity: segment.continuity } : {}),
      ...(segment.stateChange ? { stateChange: segment.stateChange } : {}),
      ...(segment.spaceAndLight
        ? { spaceAndLight: segment.spaceAndLight }
        : {}),
      ...(segment.localConstraints
        ? { localConstraints: segment.localConstraints }
        : {}),
      ...(segment.videoPrompt ? { videoPrompt: segment.videoPrompt } : {}),
      durationSec: segment.durationSec,
    },
  };
}

/**
 * 写一场的分镜段:复用 / 新建 / 软删看板镜头行,保存 multi_ref 场景计划,
 * 全片重排「分镜 N」标题。返回 分镜 N → shotId 映射。
 */
export async function setDirectorStoryboardSegments(
  userId: string,
  storyId: string,
  sceneId: string,
  input: {
    locationAnchorId: string;
    segments: StoryboardSegmentInput[];
    sceneStartMs?: number;
  },
  model: SegmentModelReference
): Promise<SetStoryboardSegmentsResult> {
  const { segments } = input;
  if (segments.length === 0)
    return reject('invalid_input', 'A scene needs at least one segment.');

  for (const [index, segment] of segments.entries()) {
    if (!segment.characterAnchorIds.length) continue;
    const conflict = conflictingCharacterAppearance(
      [
        segment.videoPrompt,
        segment.localConstraints,
        ...segment.cuts.map((cut) => cut.action),
      ]
        .filter(Boolean)
        .join('\n')
    );
    if (conflict)
      return reject(
        'character_reference_conflict',
        `Segment ${index + 1} describes appearance independently of its approved character images: "${conflict}". Remove the appearance specification; preserve actions and dialogue, and use the reference images for face, hair and wardrobe. No storyboard content was changed.`
      );
  }

  /* 1. 时长 / 参考图名额:受理前就按所选模型的带参考档位拦下。 */
  const badDuration = segments.findIndex(
    (segment) => !model.durations.includes(segment.durationSec)
  );
  if (badDuration >= 0) {
    const sorted = [...model.durations].sort((a, b) => a - b);
    return reject(
      'invalid_input',
      `Segment ${badDuration + 1} is ${segments[badDuration].durationSec}s, but ${model.name} with reference images only shoots ${sorted[0]}–${sorted[sorted.length - 1]}s (${sorted.join('/')}). Adjust the segment length.`
    );
  }
  const entities = (await listStoryEntities(userId, storyId)) ?? [];
  const byId = new Map(entities.map((entity) => [entity.id, entity]));
  const location = byId.get(input.locationAnchorId);
  if (!location || !['world', 'background'].includes(location.kind))
    return reject(
      'invalid_input',
      'Choose this scene’s existing location from list_anchors (a scene anchor attached to this film).'
    );
  if (!(location.thumbUrl ?? location.refs[0]))
    return reject(
      'invalid_input',
      `The scene "${location.name}" has no main image yet. Create the scene main image before the storyboard.`
    );
  for (const [i, segment] of segments.entries()) {
    const ids = [...new Set(segment.characterAnchorIds)];
    for (const id of ids) {
      const entity = byId.get(id);
      if (!entity || entity.kind !== 'character')
        return reject(
          'invalid_input',
          `Segment ${i + 1} names a character that is not attached to this film. Use the character ids from list_anchors.`
        );
      if (!(entity.thumbUrl ?? entity.refs[0]))
        return reject(
          'invalid_input',
          `The character "${entity.name}" has no main image yet. Create it before the storyboard.`
        );
    }
    if (ids.length + 1 > model.maxImages)
      return reject(
        'invalid_input',
        `Segment ${i + 1} has ${ids.length} characters on screen; with the scene image that exceeds the ${model.maxImages} reference images ${model.name} accepts. Split it.`
      );
  }

  /* 2. 看板现状:哪些行可复用、哪些不能动。 */
  const board = await getDirectorBoard(userId, storyId);
  if (!board) return reject('not_found', 'Story not found.');
  const sceneIndex = board.scenes.findIndex((scene) => scene.id === sceneId);
  if (sceneIndex < 0)
    return reject('not_found', 'That scene is not on this film’s board.');
  const scene = board.scenes[sceneIndex];
  const shotIds = scene.shots.map((shot) => shot.id);
  const clipRows = (
    shotIds.length
      ? await db()
          .select({ shotId: directorClip.shotId })
          .from(directorClip)
          .where(
            and(
              inArray(directorClip.shotId, shotIds),
              eq(directorClip.userId, userId),
              eq(directorClip.storyId, storyId),
              isNull(directorClip.deletedAt)
            )
          )
      : []
  ) as { shotId: string | null }[];
  const onTimeline = new Set(clipRows.map((row) => row.shotId));
  const occupied = scene.shots.filter(
    (shot) => shot.versions.length > 0 || shot.currentSpecRevisionId
  );
  const previous = scene.productionPlan;
  let targetShotIds: string[];
  let created: string[] = [];
  let extras: string[] = [];
  if (occupied.length > 0) {
    /* 已有画面:只允许段数不变的原位改写(同一批镜头行,按原顺序)。 */
    const previousRows =
      previous?.mode === 'multi_ref'
        ? [...previous.shots].sort((a, b) => a.startMs - b.startMs)
        : null;
    if (
      !previousRows ||
      previousRows.length !== segments.length ||
      occupied.some(
        (shot) => !previousRows.some((row) => row.shotId === shot.id)
      )
    )
      return reject(
        'has_footage',
        'This scene already has generated pictures or footage on its storyboard rows, so its segments cannot be re-split (that would delete them). You can still rewrite the content or video prompts of the same segments, keeping the same number of segments; otherwise keep the scene as it is.'
      );
    targetShotIds = previousRows.map((row) => row.shotId);
  } else {
    const reusable = scene.shots;
    targetShotIds = reusable.slice(0, segments.length).map((shot) => shot.id);
    extras = reusable.slice(segments.length).map((shot) => shot.id);
    const stuck = extras.filter((id) => onTimeline.has(id));
    if (stuck.length)
      return reject(
        'on_timeline',
        'This scene has more empty storyboard rows on the timeline than the new segments; they cannot be removed automatically. Use at least as many segments, or clear those rows from the timeline first.'
      );
    let after = targetShotIds.at(-1) ?? null;
    while (targetShotIds.length < segments.length) {
      const id = await createDirectorShot(userId, sceneId, {
        ...(after ? { afterShotId: after } : {}),
      });
      if (!id) {
        for (const shotId of created)
          await softDeleteDirectorShot(userId, shotId);
        return reject(
          'board_full',
          'The board cannot hold more storyboard rows for this scene.'
        );
      }
      created.push(id);
      targetShotIds.push(id);
      after = id;
    }
  }

  /* 3. 场景起点:显式给出 > 本场旧计划 > 前面各场计划的末尾。 */
  let sceneStartMs = input.sceneStartMs ?? previous?.sceneStartMs;
  if (sceneStartMs === undefined) {
    sceneStartMs = 0;
    for (const earlier of board.scenes.slice(0, sceneIndex)) {
      const plan = earlier.productionPlan;
      if (plan)
        sceneStartMs = Math.max(
          sceneStartMs,
          plan.sceneStartMs + plan.targetDurationMs
        );
    }
  }
  let cursor = sceneStartMs;
  const shots = segments.map((segment, i) => {
    const savedContinuity = previous?.shots.find(
      (row) => row.shotId === targetShotIds[i]
    )?.segment?.continuity;
    const shot = plannedSegmentShot(
      targetShotIds[i],
      { ...segment, continuity: segment.continuity ?? savedContinuity },
      cursor
    );
    cursor = shot.endMs;
    return shot;
  });
  const plan: DirectorScenePlanInput = {
    mode: 'multi_ref',
    ...(previous?.continuity ? { continuity: previous.continuity } : {}),
    sceneStartMs,
    targetDurationMs: cursor - sceneStartMs,
    locationAnchorId: input.locationAnchorId,
    shots,
  };

  /* 4. 全套校验 + 落库;失败撤掉本次新建的空镜头。 */
  const saved = await saveDirectorScenePlan(userId, storyId, sceneId, plan);
  if (!saved.ok) {
    for (const shotId of created) await softDeleteDirectorShot(userId, shotId);
    return {
      ok: false,
      error: 'scene_plan',
      message: saved.message,
      issues: saved.issues,
    };
  }
  created = [];
  for (const shotId of extras) await softDeleteDirectorShot(userId, shotId);

  /* 5. 全片重排「分镜 N」:按场景顺序,只数多图参考计划里的段。 */
  const titles = new Map<string, string>();
  let counter = 0;
  for (const each of board.scenes) {
    const rows =
      each.id === sceneId
        ? targetShotIds
        : each.productionPlan?.mode === 'multi_ref'
          ? [...each.productionPlan.shots]
              .sort((a, b) => a.startMs - b.startMs)
              .map((row) => row.shotId)
          : [];
    for (const id of rows) {
      counter += 1;
      titles.set(id, storyboardSegmentTitle(counter));
    }
  }
  const currentTitle = new Map(
    board.scenes.flatMap((each) =>
      each.shots.map((shot) => [shot.id, shot.title] as const)
    )
  );
  for (const [id, title] of titles) {
    if (currentTitle.get(id) !== title)
      await patchDirectorShot(userId, id, { title });
  }

  return {
    ok: true,
    sceneId,
    segments: targetShotIds.map((shotId, i) => ({
      title: titles.get(shotId) ?? storyboardSegmentTitle(i + 1),
      shotId,
      durationSec: segments[i].durationSec,
      cuts: segments[i].cuts.length,
      hasVideoPrompt: Boolean(segments[i].videoPrompt),
    })),
    totalDurationSec: (cursor - sceneStartMs) / 1000,
    warnings: saved.warnings,
  };
}
