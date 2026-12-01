import 'server-only';

import { and, eq, inArray, isNull, or } from 'drizzle-orm';

import { db } from '@/core/db';
import {
  creativeEntity,
  directorClip,
  directorScene,
  directorShot,
  directorShotVersion,
  directorStory,
  directorStoryEntity,
  job,
  mediaAsset,
} from '@/config/db/schema';
import {
  DirectorScenePlanInput,
  parseDirectorScenePlan,
  parseDirectorStoryboardPlan,
  type DirectorPlannedShot,
  type DirectorScenePlan,
  type DirectorScenePlanIssue,
  type DirectorSegmentReferenceImage,
  type DirectorStoryboardMode,
} from '@/shared/contracts/director-scene-plan';
import { directorClipDurationMs } from '@/shared/lib/director-timeline-timing';

import { listStoryEntities } from './creative-entity';
import { getDirectorShotSpec } from './director-shot-spec';

type Failure = {
  ok: false;
  message: string;
  issues: DirectorScenePlanIssue[];
  warnings: DirectorScenePlanIssue[];
};
type Checked =
  | Failure
  | {
      ok: true;
      plan: DirectorScenePlan;
      warnings: DirectorScenePlanIssue[];
      references: { id: string; url: string; type: string }[];
    };

const issue = (code: string, message: string, shotIds: string[] = []) => ({
  code,
  message,
  shotIds,
});
const failure = (
  issues: DirectorScenePlanIssue[],
  warnings: DirectorScenePlanIssue[] = []
): Failure => ({
  ok: false,
  message: issues.map((item) => item.message).join(' '),
  issues,
  warnings,
});

async function ownedScene(userId: string, storyId: string, sceneId: string) {
  const [scene] = await db()
    .select({
      id: directorScene.id,
      productionPlan: directorScene.productionPlan,
      storyboardPlan: directorStory.storyboardPlan,
    })
    .from(directorScene)
    .innerJoin(
      directorStory,
      and(
        eq(directorStory.id, directorScene.storyId),
        eq(directorStory.userId, directorScene.userId)
      )
    )
    .where(
      and(
        eq(directorScene.id, sceneId),
        eq(directorScene.storyId, storyId),
        eq(directorScene.userId, userId),
        isNull(directorScene.deletedAt),
        isNull(directorStory.deletedAt)
      )
    )
    .limit(1);
  return scene ?? null;
}

/**
 * 计划的生成单位(LQW-326):显式 mode 优先;缺省时 story 分镜方案选了多图参考
 * 才取 multi_ref,否则 per_shot —— 没有 mode 字段的旧计划在旧项目里原样按逐镜校验。
 */
export function resolveDirectorPlanMode(
  planMode: DirectorStoryboardMode | undefined,
  storyboardPlan: unknown
): DirectorStoryboardMode {
  if (planMode) return planMode;
  return parseDirectorStoryboardPlan(storyboardPlan)?.mode === 'multi_ref'
    ? 'multi_ref'
    : 'per_shot';
}

/**
 * 多图参考段的参考图(服务端解析,不收 LLM 给的 URL):场景主图在前,出场角色
 * 主图依次在后,场景多视角(0146 view_refs.multi_view)最后 —— 名额由出片时按模型
 * 上限裁。缺图的锚点报回 missing。
 */
export function segmentReferenceImages(
  entities: {
    id: string;
    kind: string;
    name: string;
    thumbUrl?: string | null;
    refs: string[];
    viewRefs?: { multi_view?: string } | null;
  }[],
  locationAnchorId: string,
  characterAnchorIds: string[]
): { images: DirectorSegmentReferenceImage[]; missing: string[] } {
  const byId = new Map(entities.map((entity) => [entity.id, entity]));
  const mainOf = (anchorId: string) => {
    const entity = byId.get(anchorId);
    return entity ? (entity.thumbUrl ?? entity.refs[0] ?? null) : null;
  };
  const images: DirectorSegmentReferenceImage[] = [];
  const missing: string[] = [];
  const location = byId.get(locationAnchorId);
  const locationMain = mainOf(locationAnchorId);
  if (location && locationMain)
    images.push({
      role: 'scene',
      anchorId: location.id,
      name: location.name,
      url: locationMain,
    });
  else missing.push(locationAnchorId);
  for (const anchorId of [...new Set(characterAnchorIds)]) {
    const entity = byId.get(anchorId);
    const url = mainOf(anchorId);
    if (!entity || !url) {
      missing.push(anchorId);
      continue;
    }
    if (images.some((image) => image.url === url)) continue;
    images.push({ role: 'character', anchorId, name: entity.name, url });
  }
  const multiView = location?.viewRefs?.multi_view;
  if (location && multiView && !images.some((image) => image.url === multiView))
    images.push({
      role: 'scene_view',
      anchorId: location.id,
      name: location.name,
      url: multiView,
    });
  return { images, missing };
}

export async function getDirectorScenePlan(
  userId: string,
  storyId: string,
  sceneId: string
): Promise<DirectorScenePlan | null> {
  const scene = await ownedScene(userId, storyId, sceneId);
  return parseDirectorScenePlan(scene?.productionPlan);
}

/** Re-read references and measured audio before saving and before paid submission. */
export async function checkDirectorScenePlan(
  userId: string,
  storyId: string,
  sceneId: string,
  input: DirectorScenePlanInput
): Promise<Checked> {
  const owned = await ownedScene(userId, storyId, sceneId);
  if (!owned)
    return failure([
      issue('scene_not_found', 'Scene not found in this story.'),
    ]);
  const mode = resolveDirectorPlanMode(input.mode, owned.storyboardPlan);
  const multiRef = mode === 'multi_ref';

  const referenceIds = [
    ...new Set(input.shots.flatMap((shot) => shot.referenceVersionIds)),
  ];
  /* 多图参考段不走分轨对白/口型(对白并入视频属 LQW-323),整段音频校验跳过。 */
  const audioIds = multiRef
    ? []
    : [...new Set(input.shots.flatMap((shot) => shot.dialogueClipIds))];
  const context = (await Promise.all([
    db()
      .select({ id: directorShot.id })
      .from(directorShot)
      .where(
        and(
          eq(directorShot.sceneId, sceneId),
          eq(directorShot.storyId, storyId),
          eq(directorShot.userId, userId),
          isNull(directorShot.deletedAt)
        )
      ),
    db()
      .select({
        id: directorShotVersion.id,
        url: directorShotVersion.resourceUrl,
        type: directorShotVersion.type,
        shotSpecRevisionId: directorShotVersion.shotSpecRevisionId,
      })
      .from(directorShotVersion)
      .innerJoin(
        directorShot,
        and(
          eq(directorShot.id, directorShotVersion.shotId),
          eq(directorShot.userId, directorShotVersion.userId)
        )
      )
      .where(
        and(
          inArray(directorShotVersion.id, referenceIds),
          eq(directorShotVersion.userId, userId),
          eq(directorShotVersion.storyId, storyId),
          eq(directorShot.sceneId, sceneId),
          eq(directorShot.storyId, storyId),
          isNull(directorShotVersion.deletedAt),
          isNull(directorShot.deletedAt)
        )
      ),
    audioIds.length
      ? db()
          .select({
            id: directorClip.id,
            url: directorClip.resourceUrl,
            durationMs: directorClip.durationMs,
            startMs: directorClip.timelineStartMs,
            speed: directorClip.speed,
            sourceInMs: directorClip.sourceInMs,
            sourceOutMs: directorClip.sourceOutMs,
          })
          .from(directorClip)
          .where(
            and(
              inArray(directorClip.id, audioIds),
              eq(directorClip.userId, userId),
              eq(directorClip.storyId, storyId),
              eq(directorClip.trackId, `${storyId}:vo`),
              eq(directorClip.kind, 'resource'),
              eq(directorClip.resourceType, 'audio'),
              isNull(directorClip.deletedAt)
            )
          )
      : Promise.resolve([]),
    db()
      .select({ id: creativeEntity.id, kind: creativeEntity.kind })
      .from(directorStoryEntity)
      .innerJoin(
        creativeEntity,
        eq(creativeEntity.id, directorStoryEntity.entityId)
      )
      .where(
        and(
          eq(directorStoryEntity.storyId, storyId),
          eq(directorStoryEntity.userId, userId),
          eq(creativeEntity.userId, userId)
        )
      ),
    db()
      .select({
        shotId: directorClip.shotId,
        kind: directorClip.kind,
        resourceType: directorClip.resourceType,
        timelineStartMs: directorClip.timelineStartMs,
        durationMs: directorClip.durationMs,
        sourceInMs: directorClip.sourceInMs,
        sourceOutMs: directorClip.sourceOutMs,
        speed: directorClip.speed,
        sourceMetadata: directorShotVersion.resourceMetadata,
      })
      .from(directorClip)
      .leftJoin(
        directorShot,
        and(
          eq(directorShot.id, directorClip.shotId),
          eq(directorShot.userId, directorClip.userId),
          eq(directorShot.storyId, directorClip.storyId),
          isNull(directorShot.deletedAt)
        )
      )
      .leftJoin(
        directorShotVersion,
        and(
          eq(directorShotVersion.id, directorShot.activeVersionId),
          eq(directorShotVersion.userId, directorClip.userId),
          eq(directorShotVersion.storyId, directorClip.storyId),
          isNull(directorShotVersion.deletedAt)
        )
      )
      .where(
        and(
          eq(directorClip.userId, userId),
          eq(directorClip.storyId, storyId),
          eq(directorClip.trackId, `${storyId}:video`),
          isNull(directorClip.deletedAt)
        )
      ),
  ])) as [
    { id: string }[],
    {
      id: string;
      url: string;
      type: string;
      shotSpecRevisionId: string | null;
    }[],
    {
      id: string;
      url: string | null;
      durationMs: number | null;
      startMs: number;
      speed: number;
      sourceInMs: number | null;
      sourceOutMs: number | null;
    }[],
    { id: string; kind: string }[],
    {
      shotId: string | null;
      kind: string;
      resourceType: string | null;
      timelineStartMs: number;
      durationMs: number | null;
      sourceInMs: number | null;
      sourceOutMs: number | null;
      speed: number;
      sourceMetadata: Record<string, unknown> | null;
    }[],
  ];
  const [shots, references, clips, entities, pictureClips] = context;

  const problems: DirectorScenePlanIssue[] = [];
  const warnings: DirectorScenePlanIssue[] = [];
  const byEntity = new Map(entities.map((entity) => [entity.id, entity.kind]));
  if (
    !['world', 'background'].includes(
      byEntity.get(input.locationAnchorId) ?? ''
    )
  )
    problems.push(
      issue(
        'invalid_location',
        'Choose an owned location anchor attached to this story.'
      )
    );
  const sceneShotIds = new Set(shots.map((shot) => shot.id));
  const planShotIds = new Set(input.shots.map((shot) => shot.shotId));
  // The board also holds alternatives and comparison shots. Only pictures
  // actually used within this scene window must be part of its complete plan.
  // Before editing begins a scene may therefore plan any owned shot subset.
  const sceneEndMs = input.sceneStartMs + input.targetDurationMs;
  const usedShotIds = new Set(
    pictureClips.flatMap((clip) => {
      if (
        !clip.shotId ||
        (clip.kind !== 'shot' &&
          !(
            clip.kind === 'resource' &&
            (clip.resourceType === 'image' || clip.resourceType === 'video')
          ))
      )
        return [];
      const seconds = clip.sourceMetadata?.duration;
      // Match export's whole-source duration for shot clips without an explicit
      // source window. A resource clip's own hold/window remains authoritative.
      const sourceOutMs =
        clip.sourceOutMs ??
        (clip.kind === 'shot' && clip.durationMs === null
          ? Math.round(
              (typeof seconds === 'number' &&
              Number.isFinite(seconds) &&
              seconds > 0
                ? seconds
                : 5) * 1000
            )
          : null);
      const endMs =
        clip.timelineStartMs + directorClipDurationMs({ ...clip, sourceOutMs });
      return clip.timelineStartMs < sceneEndMs && endMs > input.sceneStartMs
        ? [clip.shotId]
        : [];
    })
  );
  const unplannedUsedShotIds = [...usedShotIds].filter(
    (id) => !planShotIds.has(id)
  );
  if (unplannedUsedShotIds.length)
    problems.push(
      issue(
        'incomplete_scene',
        'Include every shot used on the video timeline within this scene window. Unused board shots may remain outside the plan.',
        unplannedUsedShotIds
      )
    );
  if (planShotIds.size !== input.shots.length)
    problems.push(
      issue('duplicate_shot', 'A shot can appear only once in the scene plan.')
    );
  const byReference = new Map(
    references.map((reference) => [reference.id, reference])
  );
  for (const shot of input.shots) {
    if (sceneShotIds.has(shot.shotId)) {
      const revision = await getDirectorShotSpec(userId, storyId, shot.shotId);
      if (revision) {
        if (shot.shotSpecRevisionId !== revision.id)
          problems.push(
            issue(
              'stale_shot_spec',
              'Re-save the scene plan with the current shot specification revision.',
              [shot.shotId]
            )
          );
        if (
          !multiRef &&
          shot.referenceVersionIds.some(
            (id) =>
              references.find((ref) => ref.id === id)?.shotSpecRevisionId !==
              revision.id
          )
        )
          problems.push(
            issue(
              'stale_reference_spec',
              'Selected frames must come from this shot specification revision.',
              [shot.shotId]
            )
          );
        const plannedCast = [...shot.characters.map((c) => c.anchorId)].sort();
        if (
          JSON.stringify(plannedCast) !==
            JSON.stringify(revision.spec.cast.map((c) => c.entityId).sort()) ||
          (revision.spec.location &&
            input.locationAnchorId !== revision.spec.location.entityId)
        )
          problems.push(
            issue(
              'shot_spec_bindings',
              'Scene plan characters and location must match the shot specification.',
              [shot.shotId]
            )
          );
      } else if (shot.shotSpecRevisionId) {
        problems.push(
          issue(
            'stale_shot_spec',
            'This shot has no current specification revision.',
            [shot.shotId]
          )
        );
      }
    }
    if (!sceneShotIds.has(shot.shotId))
      problems.push(
        issue(
          'invalid_shot',
          'A planned shot is missing or belongs to another scene.',
          [shot.shotId]
        )
      );
    if (!multiRef && shot.referenceVersionIds.length === 0)
      problems.push(
        issue(
          'reference_required',
          'Each planned shot needs at least one selected frame version.',
          [shot.shotId]
        )
      );
    if (!multiRef && shot.segment)
      problems.push(
        issue(
          'segment_requires_multi_ref',
          'Segment content belongs to the multi-reference storyboard plan; per-shot plans use selected frames instead.',
          [shot.shotId]
        )
      );
    if (multiRef && !shot.segment)
      problems.push(
        issue(
          'segment_missing',
          'A multi-reference storyboard row needs its segment content (cuts and duration). Save the scene with set_storyboard_segments.',
          [shot.shotId]
        )
      );
    if (
      multiRef &&
      shot.segment &&
      shot.endMs - shot.startMs !== shot.segment.durationSec * 1000
    )
      problems.push(
        issue(
          'segment_duration_mismatch',
          'A storyboard segment window must equal its video duration.',
          [shot.shotId]
        )
      );
    if (shot.referenceVersionIds.some((id) => !byReference.has(id)))
      problems.push(
        issue(
          'invalid_reference',
          'A selected reference version is missing, deleted, or outside this scene.',
          [shot.shotId]
        )
      );
    if (
      new Set(shot.characters.map((character) => character.anchorId)).size !==
      shot.characters.length
    )
      problems.push(
        issue(
          'duplicate_character',
          'A character needs one unambiguous state per shot.',
          [shot.shotId]
        )
      );
    if (
      shot.characters.some(
        (character) => byEntity.get(character.anchorId) !== 'character'
      )
    )
      problems.push(
        issue(
          'invalid_character',
          'A planned character is not attached to this story or is not owned.',
          [shot.shotId]
        )
      );
    if (
      !multiRef &&
      shot.purpose === 'onscreen_dialogue' &&
      (!shot.dialogueClipIds.length || !shot.characters.length)
    )
      problems.push(
        issue(
          'dialogue_missing',
          'An on-screen speaking shot needs a character and existing measured dialogue.',
          [shot.shotId]
        )
      );
    // Each lip-sync job starts from the original picture source. Applying two
    // separate recordings to one shot would replace the first mouth performance.
    if (
      !multiRef &&
      shot.purpose === 'onscreen_dialogue' &&
      shot.dialogueClipIds.length > 1
    )
      problems.push(
        issue(
          'multiple_onscreen_dialogue',
          'An on-screen speaking shot supports one complete measured audio clip. Combine its lines into one audio clip or split them into separate shots before lip-sync; repeated lip-sync passes would replace earlier dialogue.',
          [shot.shotId]
        )
      );
  }

  // Scene time is absolute on the shared timeline; no fixed per-shot duration.
  const ordered = [...input.shots].sort((a, b) => a.startMs - b.startMs);
  let cursor = input.sceneStartMs;
  const characterState = new Map<string, { pose: string; shotId: string }>();
  for (const shot of ordered) {
    if (shot.startMs !== cursor || shot.endMs <= shot.startMs)
      problems.push(
        issue(
          'invalid_timing',
          'Planned shots must cover the scene consecutively without overlaps, gaps, or empty windows.',
          [shot.shotId]
        )
      );
    cursor = shot.endMs;
    for (const character of shot.characters) {
      const before = characterState.get(character.anchorId);
      if (before && before.pose !== character.pose) {
        const transition = character.transition;
        if (
          !transition ||
          transition.fromPose !== before.pose ||
          transition.toPose !== character.pose
        )
          /* 多图参考段内姿态由段视频提示词描述,跨段姿态变化只提示不拦。 */
          (multiRef ? warnings : problems).push(
            issue(
              'pose_transition_missing',
              `Character ${character.anchorId} changes from ${before.pose} to ${character.pose}; specify the transition action or keep the same pose.`,
              [before.shotId, shot.shotId]
            )
          );
        else
          warnings.push(
            issue(
              'pose_transition_needs_playback',
              'The planned posture transition must still be visible in playback; text is not visual acceptance.',
              [before.shotId, shot.shotId]
            )
          );
      }
      characterState.set(character.anchorId, {
        pose: character.pose,
        shotId: shot.shotId,
      });
    }
  }
  if (cursor !== input.sceneStartMs + input.targetDurationMs)
    problems.push(
      issue(
        'duration_mismatch',
        'The scene plan does not add up to its target duration.'
      )
    );

  const mediaBase = (process.env.NEXT_PUBLIC_MEDIA_BASE_URL ?? '').replace(
    /\/$/,
    ''
  );
  const keyFor = (url: string | null) =>
    mediaBase && url?.startsWith(`${mediaBase}/`)
      ? url.slice(mediaBase.length + 1)
      : null;
  const audioKeys = clips.flatMap((clip) => {
    const key = keyFor(clip.url);
    return key ? [key] : [];
  });
  const assets: {
    key: string;
    durationMs: number | null;
    contentType: string;
    state: string;
  }[] = audioKeys.length
    ? await db()
        .select({
          key: mediaAsset.r2Key,
          durationMs: mediaAsset.durationMs,
          contentType: mediaAsset.contentType,
          state: mediaAsset.state,
        })
        .from(mediaAsset)
        .leftJoin(job, eq(job.id, mediaAsset.jobId))
        .where(
          and(
            inArray(mediaAsset.r2Key, audioKeys),
            or(
              and(
                eq(mediaAsset.ownerId, userId),
                eq(mediaAsset.ownerType, 'user')
              ),
              eq(job.createdByUserId, userId)
            )
          )
        )
    : [];
  const byAsset = new Map(assets.map((asset) => [asset.key, asset]));
  const audio: DirectorScenePlan['audio'] = [];
  for (const clipId of audioIds) {
    const clip = clips.find((item) => item.id === clipId);
    const key = keyFor(clip?.url ?? null);
    const asset = key ? byAsset.get(key) : undefined;
    const usingShotIds = input.shots
      .filter((shot) => shot.dialogueClipIds.includes(clipId))
      .map((shot) => shot.shotId);
    if (
      !clip?.url ||
      !asset?.contentType.startsWith('audio/') ||
      !asset.durationMs ||
      !['STORED', 'MODERATED'].includes(asset.state)
    ) {
      problems.push(
        issue(
          'unmeasured_audio',
          'A dialogue clip is missing or lacks an owned, available audio asset with a measured duration.',
          usingShotIds
        )
      );
      continue;
    }
    if (
      clip.speed !== 1 ||
      (clip.sourceInMs ?? 0) !== 0 ||
      (clip.sourceOutMs !== null &&
        Math.abs(clip.sourceOutMs - asset.durationMs) > 50) ||
      clip.durationMs === null ||
      Math.abs(clip.durationMs - asset.durationMs) > 50
    )
      problems.push(
        issue(
          'audio_duration_mismatch',
          'Scene planning currently requires the complete measured dialogue at normal speed, without a source trim. Reuse the original line or explicitly align the source before planning.',
          usingShotIds
        )
      );
    const endMs = clip.startMs + asset.durationMs;
    if (
      clip.startMs < input.sceneStartMs ||
      endMs > input.sceneStartMs + input.targetDurationMs + 50
    )
      problems.push(
        issue(
          'dialogue_outside_scene',
          'Dialogue extends outside this scene; set its timing before preparing the complete cut.',
          usingShotIds
        )
      );
    for (const shot of input.shots.filter((shot) =>
      shot.dialogueClipIds.includes(clipId)
    )) {
      const overlaps = clip.startMs < shot.endMs && endMs > shot.startMs;
      const fits = clip.startMs >= shot.startMs && endMs <= shot.endMs + 50;
      if (!overlaps || (shot.purpose === 'onscreen_dialogue' && !fits))
        problems.push(
          issue(
            'dialogue_outside_shot',
            'Dialogue must overlap its shot; an on-screen line must fit inside the planned shot window.',
            [shot.shotId]
          )
        );
    }
    audio.push({
      clipId,
      url: clip.url,
      startMs: clip.startMs,
      durationMs: asset.durationMs,
      sourceInMs: clip.sourceInMs ?? 0,
      sourceOutMs: clip.sourceOutMs,
      speed: clip.speed,
    });
  }
  let shotsOut = input.shots;
  if (multiRef) {
    const entities = (await listStoryEntities(userId, storyId)) ?? [];
    shotsOut = input.shots.map((shot) => {
      if (!shot.segment) return shot;
      const resolved = segmentReferenceImages(
        entities,
        input.locationAnchorId,
        shot.characters.map((character) => character.anchorId)
      );
      if (resolved.missing.length)
        problems.push(
          issue(
            'reference_missing',
            'The scene or a character in this segment has no main image yet. Create the missing main image before planning its video.',
            [shot.shotId]
          )
        );
      return {
        ...shot,
        segment: { ...shot.segment, referenceImages: resolved.images },
      };
    });
  }
  if (problems.length) return failure(problems, warnings);
  return {
    ok: true,
    plan: {
      ...input,
      ...(multiRef ? { mode, shots: shotsOut } : {}),
      version: 1,
      savedAt: new Date().toISOString(),
      audio,
    },
    warnings,
    references,
  };
}

export async function saveDirectorScenePlan(
  userId: string,
  storyId: string,
  sceneId: string,
  input: DirectorScenePlanInput
): Promise<Checked> {
  const parsed = DirectorScenePlanInput.safeParse(input);
  if (!parsed.success)
    return failure([
      issue(
        'invalid_plan',
        parsed.error.issues[0]?.message ?? 'Invalid scene plan.'
      ),
    ]);
  const checked = await checkDirectorScenePlan(
    userId,
    storyId,
    sceneId,
    parsed.data
  );
  if (!checked.ok) return checked;
  const updated = await db()
    .update(directorScene)
    .set({ productionPlan: checked.plan })
    .where(
      and(
        eq(directorScene.id, sceneId),
        eq(directorScene.storyId, storyId),
        eq(directorScene.userId, userId),
        isNull(directorScene.deletedAt)
      )
    )
    .returning({ id: directorScene.id });
  if (!updated.length)
    return failure([issue('scene_not_found', 'Scene no longer exists.')]);
  return checked;
}

export async function validateDirectorPlannedShot(
  userId: string,
  storyId: string,
  shotId: string,
  options: {
    operation: 'video' | 'lipsync';
    requirePlan?: boolean;
    audioUrl?: string;
    imageUrl?: string;
  }
): Promise<
  | Failure
  | { ok: true; planned: false }
  | {
      ok: true;
      planned: true;
      /** 生成单位(LQW-326);multi_ref 时 shot.segment.referenceImages 是本次重新解析的。 */
      mode: DirectorStoryboardMode;
      plan: DirectorScenePlan;
      shot: DirectorPlannedShot;
      warnings: DirectorScenePlanIssue[];
    }
> {
  const [shot] = await db()
    .select({ sceneId: directorShot.sceneId })
    .from(directorShot)
    .where(
      and(
        eq(directorShot.id, shotId),
        eq(directorShot.storyId, storyId),
        eq(directorShot.userId, userId),
        isNull(directorShot.deletedAt)
      )
    )
    .limit(1);
  if (!shot)
    return failure([
      issue('shot_not_found', 'Shot not found in this story.', [shotId]),
    ]);
  const scene = await ownedScene(userId, storyId, shot.sceneId);
  if (!scene)
    return failure([
      issue('scene_not_found', 'Scene not found in this story.', [shotId]),
    ]);
  if (scene.productionPlan === null && !options.requirePlan)
    return { ok: true, planned: false };
  const plan = parseDirectorScenePlan(scene.productionPlan);
  if (!plan)
    return failure([
      issue(
        'plan_required',
        'Save the scene plan using existing dialogue, references and character blocking before rendering.',
        [shotId]
      ),
    ]);
  const {
    version: _version,
    savedAt: _savedAt,
    audio: _audio,
    ...input
  } = plan;
  /*
   * 存下的计划:多图参考保存时总是显式写 mode,所以没有 mode 的一定是旧逐镜计划 ——
   * 即使 story 之后在方案卡上选了多图参考,也按逐镜校验,不改变旧计划的行为。
   */
  const mode: DirectorStoryboardMode = plan.mode ?? 'per_shot';
  const checked = await checkDirectorScenePlan(userId, storyId, shot.sceneId, {
    ...input,
    mode,
  });
  if (!checked.ok) return checked;
  if (JSON.stringify(plan.audio) !== JSON.stringify(checked.plan.audio))
    return failure([
      issue(
        'stale_audio',
        'Dialogue changed after the scene plan was saved. Re-plan with its current measured timing.',
        [shotId]
      ),
    ]);
  /* 多图参考取本次重新解析的参考图(换过角色/场景主图后不拿旧图出片)。 */
  const plannedShot = (
    mode === 'multi_ref' ? checked.plan.shots : plan.shots
  ).find((item) => item.shotId === shotId);
  if (!plannedShot)
    return failure([
      issue(
        'shot_not_planned',
        'This shot is not included in the saved scene plan.',
        [shotId]
      ),
    ]);
  if (mode === 'multi_ref' && options.operation === 'lipsync')
    return failure([
      issue('multi_ref_lipsync', '多图参考段暂不支持口型,见 LQW-323。', [
        shotId,
      ]),
    ]);
  if (options.operation === 'lipsync') {
    if (plannedShot.purpose !== 'onscreen_dialogue')
      return failure([
        issue(
          'not_onscreen_speaker',
          'Do not lip-sync a reaction, insert, or off-screen voice shot.',
          [shotId]
        ),
      ]);
    if (
      !options.audioUrl ||
      !plan.audio.some(
        (audio) =>
          plannedShot.dialogueClipIds.includes(audio.clipId) &&
          audio.url === options.audioUrl
      )
    )
      return failure([
        issue(
          'unplanned_dialogue',
          'Use the measured dialogue assigned to this speaking shot.',
          [shotId]
        ),
      ]);
  }
  if (
    mode === 'per_shot' &&
    options.operation === 'video' &&
    (!options.imageUrl ||
      !checked.references.some(
        (reference) =>
          plannedShot.referenceVersionIds.includes(reference.id) &&
          reference.type === 'image' &&
          reference.url === options.imageUrl
      ))
  )
    return failure([
      issue(
        'unplanned_start_frame',
        'Use an existing image version selected in the scene plan as the starting frame.',
        [shotId]
      ),
    ]);
  return {
    ok: true,
    planned: true,
    mode,
    plan,
    shot: plannedShot,
    warnings: checked.warnings,
  };
}
