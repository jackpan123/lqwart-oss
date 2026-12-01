import { z } from 'zod';

import { SceneContinuity, SegmentContinuity } from './director-continuity';

const id = z.string().trim().min(1).max(120);
const note = z.string().trim().min(1).max(600);
const ms = z.number().int().min(0).max(86_400_000);

export const DirectorCharacterPose = z.enum([
  'standing',
  'seated',
  'lying',
  'moving',
  'other',
]);

/** Planned blocking is production input, never a claim that the pixels passed QA. */
export const DirectorPlannedCharacter = z
  .object({
    anchorId: id,
    appearance: note,
    pose: DirectorCharacterPose,
    position: note,
    eyeline: note,
    transition: z
      .object({
        fromPose: DirectorCharacterPose,
        toPose: DirectorCharacterPose,
        description: note,
      })
      .strict()
      .optional(),
  })
  .strict();

/**
 * 生成单位(LQW-326,ADR 0011):
 * - `per_shot` = 1 镜 = 1 首帧 = 1 视频(历史行为;没有 mode 字段的旧计划一律按它);
 * - `multi_ref` = 多图参考分镜段:一个看板镜头行 = 一段多镜头视频,段内镜头写在
 *   计划条目的 `segment` 里,不出首帧,参考图 = 场景/角色主图。
 */
export const DIRECTOR_STORYBOARD_MODES = ['per_shot', 'multi_ref'] as const;
export const DirectorStoryboardMode = z.enum(DIRECTOR_STORYBOARD_MODES);
export type DirectorStoryboardMode = z.infer<typeof DirectorStoryboardMode>;

/**
 * story 级分镜方案(0148 director_story.storyboard_plan):分镜方案卡的答复。
 * mode 用卡上的词(multi_ref / grid);宫格图仍走逐镜链路。
 */
export const DirectorStoryboardPlan = z.object({
  mode: z.enum(['multi_ref', 'grid']),
  videoModelSlug: z.string().trim().min(1).max(100),
  resolution: z.string().trim().min(1).max(10),
});
export type DirectorStoryboardPlan = z.infer<typeof DirectorStoryboardPlan>;

/** 读面收口:脏值(手改库/未来扩档回滚)当「未选」,不把 story 读面打挂。 */
export function parseDirectorStoryboardPlan(
  value: unknown
): DirectorStoryboardPlan | null {
  const parsed = DirectorStoryboardPlan.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export const DirectorSegmentCut = z
  .object({
    index: z.number().int().min(1).max(500),
    framing: z.string().trim().min(1).max(60),
    camera: z.string().trim().min(1).max(600),
    action: z.string().trim().min(1).max(1200),
    line: z.string().trim().min(1).max(600).optional(),
    sound: z.string().trim().min(1).max(300).optional(),
  })
  .strict();
export type DirectorSegmentCut = z.infer<typeof DirectorSegmentCut>;

/**
 * 段参考图:服务端按锚点解析写入(同 audio 由服务端测量的先例),从不收 LLM
 * 给的 URL。role:scene = 场景主图,character = 出场角色主图,scene_view = 场景多视角。
 */
export const DirectorSegmentReferenceImage = z
  .object({
    role: z.enum(['scene', 'character', 'scene_view']),
    anchorId: id,
    name: z.string().max(200),
    url: z.string().url(),
  })
  .strict();
export type DirectorSegmentReferenceImage = z.infer<
  typeof DirectorSegmentReferenceImage
>;

/** 多图参考分镜段的内容(只在 multi_ref 计划里出现)。 */
export const DirectorPlannedSegment = z
  .object({
    continuity: SegmentContinuity.optional(),
    cuts: z.array(DirectorSegmentCut).min(1).max(12),
    stateChange: z.string().trim().min(1).max(600).optional(),
    spaceAndLight: z.string().trim().min(1).max(600).optional(),
    localConstraints: z.string().trim().min(1).max(800).optional(),
    videoPrompt: z.string().trim().min(1).max(4000).optional(),
    durationSec: z.number().int().min(1).max(60),
    referenceImages: z.array(DirectorSegmentReferenceImage).max(40).optional(),
  })
  .strict();
export type DirectorPlannedSegment = z.infer<typeof DirectorPlannedSegment>;

/**
 * 段视频的参考图与映射头(纯函数,可单测)。顺序:图1 场景主图,图2 起出场角色
 * 主图,名额够再带场景多视角。场景 + 角色超过模型上限 → 返回 error,不裁角色。
 * @图1是「…」」)。
 */
export function segmentVideoReferences(
  images: DirectorSegmentReferenceImage[],
  maxImages: number,
  reviewedViewUrls: readonly string[] = []
):
  | { ok: true; urls: string[]; header: string }
  | { ok: false; message: string } {
  const scene = images.filter((image) => image.role === 'scene');
  const characters = images.filter((image) => image.role === 'character');
  const views = images.filter(
    (image) =>
      image.role === 'scene_view' && reviewedViewUrls.includes(image.url)
  );
  if (
    scene.length !== 1 ||
    new Set(characters.map((image) => image.anchorId)).size !==
      characters.length
  )
    return {
      ok: false,
      message:
        'Use one scene main image and exactly one identity reference per character.',
    };
  const required = [...scene.slice(0, 1), ...characters];
  if (required.length > maxImages)
    return {
      ok: false,
      message: `This segment needs ${required.length} reference images (scene plus every on-screen character) but the chosen model takes at most ${maxImages}. Split the segment so fewer characters appear together.`,
    };
  const picked = [
    ...required,
    ...views.slice(0, Math.max(0, maxImages - required.length)),
  ];
  const tag = (image: DirectorSegmentReferenceImage) =>
    `@图${picked.indexOf(image) + 1}`;
  const lines: string[] = [];
  if (characters.length)
    lines.push(
      `角色参考：${characters
        .map((image) => `${tag(image)}是「${image.name}」`)
        .join('；')}`
    );
  const sceneParts = picked
    .filter((image) => image.role !== 'character')
    .map((image) =>
      image.role === 'scene'
        ? `${tag(image)}是「${image.name}」`
        : `${tag(image)}是「${image.name}」的多视角图`
    );
  lines.push(`场景参考：${sceneParts.join('；')}`);
  lines.push(
    '场景连续性：场景主图是空间布局的依据。保持门窗、柜台、固定道具的相对位置、文字与时钟读数；切换机位不改变布景，不镜像场景。多视角图仅辅助理解，不覆盖主图。时间变化须由剧情明确说明。'
  );
  if (characters.length)
    lines.push(
      '人物一致性：每个角色的脸、发型、服装严格以对应角色参考图为准，跨镜头、跨分镜保持一致；角色参考图里的背景、站姿与光线不沿用。文字只描述动作、表情、站位与对白，不重新设计人物造型。'
    );
  return {
    ok: true,
    urls: picked.map((image) => image.url),
    header: lines.join('\n'),
  };
}

export const DirectorPlannedShot = z
  .object({
    shotId: id,
    shotSpecRevisionId: id.optional(),
    purpose: z.enum(['onscreen_dialogue', 'reaction', 'voiceover', 'insert']),
    startMs: ms,
    endMs: ms,
    dialogueClipIds: z.array(id).max(30),
    /** 逐镜至少一张首帧版本(校验在 checkDirectorScenePlan 按模式做);多图参考可为空。 */
    referenceVersionIds: z.array(id).max(12),
    characters: z.array(DirectorPlannedCharacter).max(12),
    entryAction: note,
    exitAction: note,
    segment: DirectorPlannedSegment.optional(),
  })
  .strict();
export type DirectorPlannedShot = z.infer<typeof DirectorPlannedShot>;

/** Only explicit adoption enables scene-first guards; existing projects stay usable. */
export const DirectorScenePlanInput = z
  .object({
    /** 缺省 = story 分镜方案为多图参考时取 multi_ref,否则 per_shot(旧计划没有这一位)。 */
    mode: DirectorStoryboardMode.optional(),
    sceneStartMs: ms,
    targetDurationMs: z.number().int().min(500).max(600_000),
    locationAnchorId: id,
    continuity: SceneContinuity.optional(),
    shots: z.array(DirectorPlannedShot).min(1).max(200),
  })
  .strict();
export type DirectorScenePlanInput = z.infer<typeof DirectorScenePlanInput>;

/** Audio measurements are captured server-side from owned media assets, not the LLM. */
export const DirectorScenePlan = DirectorScenePlanInput.extend({
  version: z.literal(1),
  savedAt: z.string().datetime(),
  audio: z.array(
    z
      .object({
        clipId: id,
        url: z.string().url(),
        startMs: ms,
        durationMs: z.number().int().positive(),
        sourceInMs: ms,
        sourceOutMs: ms.nullable(),
        speed: z.number().positive(),
      })
      .strict()
  ),
}).strict();
export type DirectorScenePlan = z.infer<typeof DirectorScenePlan>;

export interface DirectorScenePlanIssue {
  code: string;
  message: string;
  shotIds: string[];
}

/** Invalid stored plans stay visible as missing, and cannot silently satisfy strict mode. */
export function parseDirectorScenePlan(
  value: unknown
): DirectorScenePlan | null {
  const parsed = DirectorScenePlan.safeParse(value);
  return parsed.success ? parsed.data : null;
}
