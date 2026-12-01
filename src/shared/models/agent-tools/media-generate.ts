/**
 * 媒体生成域工具(M2 从 director-agent-turn.ts 原样抽取):
 * generate_image / generate_video / generate_voiceover / generate_dialogue /
 * generate_music / lipsync_shot / check_generation。
 *
 * 纪律不变:生成一律走内核预留链路(submitDirectorGeneration → submitJob →
 * credit_reservation HELD→CAPTURED);execute 绝不 throw;幂等作用域 =
 * 本回合 messageId(对话批再 + 行号)。
 */
import { z } from 'zod';

import {
  DirectorClipCreateInput,
  directorTrackId,
  type DirectorResourceMetadata,
} from '@/shared/contracts/director';
import { directorDefaultModel } from '@/shared/contracts/director-model-policy';
import type { DirectorPlannedShot } from '@/shared/contracts/director-scene-plan';
import {
  directorStyleById,
  directorStyleReferenceUrl,
} from '@/shared/contracts/director-styles';
import { directorClipDurationMs } from '@/shared/lib/director-timeline-timing';

import { listStoryEntities } from '../creative-entity';
import { ensureDialogueVoiceVersion } from '../creative-entity-versions';
import { resolveAnchorRefs } from '../director-anchors';
import {
  getDirectorBoard,
  reconcileDirectorGenerations,
} from '../director-board';
import { createDirectorClip, listDirectorClips } from '../director-clip';
import {
  dialogueGenerationInput,
  measuredDialogueWindow,
} from '../director-dialogue';
import {
  computeLipsyncDuration,
  defaultLipSyncModel,
  LIPSYNC_CONSTRAINTS,
  prepareDirectorLipSyncAudio,
  prepareDirectorLipSyncVideo,
  probeOwnAudioSeconds,
} from '../director-lipsync';
import { resolveDirectorLipSyncSource } from '../director-lipsync-source';
import {
  landShotVersionFromJob,
  landTrackClipFromJob,
  submitDirectorGeneration,
} from '../director-media-tools';
import { validateDirectorPlannedShot } from '../director-scene-plan';
import { resolveDirectorFrameReferences } from '../director-scene-references';
import { segmentFingerprint } from '../director-segment-quote';
import { getDirectorSegmentQuote } from '../director-spend-quote';
import { segmentVideoReferences } from '../director-storyboard-segments';
import {
  resolveDialogueVoice,
  routeVoiceover,
  ttsModelFamily,
} from '../director-voice';
import {
  assetOf,
  fail,
  isOwnMediaUrl,
  progressSchema,
  WAIT_IMAGE_MS,
  WAIT_LIPSYNC_MS,
  WAIT_MUSIC_MS,
  WAIT_TTS_MS,
  WAIT_VIDEO_MS,
  type DirectorToolContext,
  type DirectorToolDefinition,
} from './common';

export function createGenerateImageTool(
  ctx: DirectorToolContext
): DirectorToolDefinition<typeof parameters> {
  const parameters = z.object({
    prompt: z.string().min(1).max(4000),
    aspectRatio: z
      .string()
      .optional()
      .describe('e.g. "16:9". Defaults to the story\'s locked aspect ratio.'),
    shotId: z
      .string()
      .optional()
      .describe("Land the image as this shot's active version."),
    modelSlug: z
      .string()
      .optional()
      .describe(
        'A slug from catalogue.image or find_models; defaults to the flagship quality model. Use a lower tier only when the user explicitly requests it.'
      ),
    anchorIds: z
      .array(z.string())
      .max(8)
      .optional()
      .describe(
        'Anchor entityIds (from create_anchors / list_anchors) whose reference images this frame must match. Pass every character who appears plus the location — this is what keeps the same face and the same set across the film.'
      ),
    continuityShotId: z
      .string()
      .optional()
      .describe(
        'Reuse a starting frame from this same scene to preserve set geometry, lighting and screen direction. Defaults to the nearest earlier shot; no new reference image is generated.'
      ),
    progress: progressSchema,
  });
  return {
    name: 'generate_image',
    description:
      'Generate a still image (a storyboard frame, a poster, or a starting frame for image-to-video). Pass shotId to save a version on that shot. Check active/placement; reviewed footage is preserved and the result may be a candidate. Waits for the result and returns the real URL and pixel size.',
    parameters,
    /*
     * 第二个参数是 SDK 的 `ToolCallOptions` —— `toolCallId` **只在这里**
     * 拿得到(外层流循环拿得到的是它自己那份,进不了 execute 体内)。
     * media 事件靠它挂回本次调用(`agent-contract-25`)。
     */
    execute: async (
      {
        prompt,
        aspectRatio,
        shotId,
        modelSlug,
        anchorIds,
        continuityShotId,
        progress,
      },
      { toolCallId }
    ) => {
      const { userId, storyId, state0, messageId } = ctx;
      const pool = state0.catalog.image;
      const model = modelSlug
        ? pool.find((entry) => entry.slug === modelSlug)
        : directorDefaultModel(pool, 'image');
      if (!model) {
        return fail(
          'unavailable',
          modelSlug
            ? `${modelSlug} is not an available image model`
            : 'no image model is available right now'
        );
      }
      const ratio = aspectRatio ?? ctx.getAspectLock() ?? undefined;
      const references = await resolveDirectorFrameReferences(
        userId,
        storyId,
        shotId,
        anchorIds ?? [],
        continuityShotId
      );
      if (!references.ok) return fail('invalid_input', references.message);
      const anchorRefs = [...references.urls];
      const style = directorStyleById(ctx.state0.story.styleId);
      const styleRef = style ? directorStyleReferenceUrl(style) : null;
      if (style) {
        if (styleRef && !anchorRefs.includes(styleRef))
          anchorRefs.push(styleRef);
        prompt += `\nVisual style: ${style.name} — match the look of the style reference image (palette, rendering, line and lighting), not its content.`;
      }
      if (references.continuityVersionId)
        prompt +=
          '\nContinuity: the final reference is an existing shot in this same scene. Preserve the set geometry, door/window positions, light direction, props and character wardrobe. Follow the requested new camera framing and action without redesigning the room.';
      const outcome = await submitDirectorGeneration({
        userId,
        storyId,
        /* 幂等作用域 = 本回合:上游超时后模型重发同一调用会收敛成
           duplicate(零新预留),而不是受理成第二单双份扣钱。 */
        idempotencySeed: messageId,
        ...(shotId ? { shotId } : {}),
        ...(anchorRefs.length > 0 ? { referenceImageUrls: anchorRefs } : {}),
        tool: 'create-image',
        modelSlug: model.slug,
        input: {
          prompt,
          imageCount: 1,
          toolParams: {
            directorContinuity: {
              anchorIds: references.anchorIds,
              locationId: references.locationId,
              sourceFrameVersionId: references.continuityVersionId,
            },
          },
          ...(ratio ? { aspectRatio: ratio } : {}),
        },
      });
      ctx.recordSpend(outcome);
      if (!outcome.ok || !outcome.jobId) {
        return ctx.failSubmit(outcome, progress.title);
      }
      const snap = await ctx.waiter.wait(
        outcome.jobId,
        ctx.budgetMs(WAIT_IMAGE_MS)
      );
      if (!snap.terminal) {
        ctx.stillRendering.add(outcome.jobId);
        return {
          ok: true as const,
          jobId: outcome.jobId,
          status: 'running',
          note: 'still rendering — check_generation with this jobId later',
        };
      }
      if (snap.status !== 'SUCCEEDED') {
        /* 失败终态 = 内核已全额释放预留 = 这一单没花钱,账上撤掉。 */
        ctx.dropSpend(outcome.jobId);
        return fail(
          'generation_failed',
          snap.errorMessage ?? snap.error ?? snap.status
        );
      }
      const asset = assetOf(snap);
      if (!asset) return ctx.settling(outcome.jobId);
      ctx.emitMedia('image', [asset.url], {
        model: outcome.modelName,
        toolCallId,
        jobId: outcome.jobId,
      });
      const landed = shotId
        ? await landShotVersionFromJob(userId, shotId, outcome.jobId, snap)
        : null;
      ctx.stillRendering.add(outcome.jobId);
      return {
        ok: true as const,
        jobId: outcome.jobId,
        url: asset.url,
        continuity: {
          locationId: references.locationId,
          sourceFrameVersionId: references.continuityVersionId,
        },
        width: asset.width,
        height: asset.height,
        ...(landed
          ? {
              versionId: landed.versionId,
              active: landed.active,
              placement: landed.placement,
              activationReason: landed.activationReason,
            }
          : {}),
        /* 锚点到底带上了没有,如实回报 —— 「带上了」和「没带上」对成片
           是两个结局,模型不能靠猜(参考图落位回执见 media-tools)。 */
        ...(outcome.referenceImages
          ? { anchorsApplied: outcome.referenceImages }
          : {}),
      };
    },
  };
}

export function createGenerateVideoTool(
  ctx: DirectorToolContext
): DirectorToolDefinition<typeof parameters> {
  const parameters = z.object({
    prompt: z
      .string()
      .min(1)
      .max(4000)
      .describe(
        'The video prompt, shaped for the engine that renders it (MiniMax H3: the English field format in the playbook). A storyboard segment ignores it and uses its saved video prompt.'
      ),
    shotId: z.string().describe('The shot this footage belongs to.'),
    durationSec: z.number().int().min(1).max(60),
    imageUrl: z
      .string()
      .optional()
      .describe('Starting frame; switches to the image-to-video pool.'),
    modelSlug: z
      .string()
      .optional()
      .describe(
        'An exact slug from the system shortlist or find_models; never silently substitute a different user-requested engine.'
      ),
    resolution: z.string().optional().describe('e.g. "720p".'),
    generateAudio: z
      .boolean()
      .optional()
      .describe(
        'Whether the video engine should generate its own audio. Set false when using separately recorded dialogue; pricing uses the same shared video form.'
      ),
    aspectRatio: z
      .string()
      .optional()
      .describe(
        'Defaults to the story lock; image-to-video forwards it only when that engine declares aspect ratios.'
      ),
    anchorIds: z
      .array(z.string())
      .max(8)
      .optional()
      .describe(
        'Anchor entityIds whose look this shot must match. Only some engines take reference images — the result tells you whether they were actually applied. The reliable way to lock a face is still: generate_image with these anchorIds to make the starting frame, then shoot from that frame.'
      ),
    progress: progressSchema,
  });
  return {
    name: 'generate_video',
    description:
      "Shoot a video clip for one shot. Without imageUrl this is text-to-video; with imageUrl it is image-to-video from that starting frame. durationSec is REQUIRED and must be one of the chosen engine's supported durations (see the catalogue) — video is billed per second, so an unsupported duration is refused rather than silently snapped to another length. Waits for the render and lands the result as the shot's active version. For a multi-reference storyboard segment (a row saved by set_storyboard_segments) pass its shotId with durationSec = the segment length and no imageUrl: the system uses the segment's saved video prompt, the scene and character reference images and the storyboard-plan model and resolution.",
    parameters,
    execute: async (
      {
        prompt,
        shotId,
        durationSec,
        imageUrl,
        modelSlug,
        resolution,
        generateAudio,
        aspectRatio,
        anchorIds,
        progress,
      },
      { toolCallId }
    ) => {
      const { userId, storyId, production, messageId } = ctx;
      const planned = await validateDirectorPlannedShot(
        userId,
        storyId,
        shotId,
        {
          operation: 'video',
          requirePlan: Boolean(production),
          imageUrl,
        }
      );
      if (!planned.ok) return fail('scene_plan', planned.message);
      /* 多图参考分镜段(LQW-326):按段出片,不走首帧 / 逐镜链路。 */
      if (planned.planned && planned.mode === 'multi_ref') {
        if (!planned.shot.segment)
          return fail(
            'scene_plan',
            'This storyboard row has no segment content. Save the scene with set_storyboard_segments first.'
          );
        return shootStoryboardSegment(ctx, {
          shotId,
          segment: planned.shot.segment,
          scenePlan: planned.plan,
          imageUrl,
          modelSlug,
          resolution,
          generateAudio,
          aspectRatio,
          toolCallId,
          progressTitle: progress.title,
        });
      }
      if (planned.planned)
        prompt += `\nScene blocking (preserve throughout this shot): ${JSON.stringify(planned.shot)}`;
      const i2v = Boolean(imageUrl);
      const pool = i2v ? ctx.pools.i2v : ctx.pools.t2v;
      if (pool.length === 0) {
        return fail('unavailable', 'no video engine is available right now');
      }
      const lane = i2v ? 'image-to-video' : 'text-to-video';
      const selectedSlug = production?.videoModelSlug ?? modelSlug;
      if (production && modelSlug && modelSlug !== production.videoModelSlug) {
        return fail(
          'invalid_input',
          'Use the model selected in production settings; do not substitute another engine.'
        );
      }
      // Never substitute a lower-tier engine merely to fit a duration or balance.
      const model = selectedSlug
        ? pool.find((entry) => entry.slug === selectedSlug)
        : directorDefaultModel(pool, 'video');
      if (!model) {
        const lengths = [
          ...new Set(pool.flatMap((entry) => entry.durations)),
        ].sort((a, b) => a - b);
        return fail(
          'unavailable',
          modelSlug
            ? `${modelSlug} is not in the ${lane} pool`
            : `the flagship ${lane} engine is unavailable; available lengths are ${lengths.join('/')}s. Do not silently choose another engine`
        );
      }
      if (!model.durations.includes(durationSec)) {
        return fail(
          'invalid_input',
          `${model.name} only shoots ${model.durations.join('/')}s — pick one of those or another engine`
        );
      }
      resolution = production?.resolution ?? resolution;
      if (production) generateAudio = false;
      if (resolution && !model.resolutions.includes(resolution)) {
        return fail(
          'invalid_input',
          `${model.name} supports ${model.resolutions.join('/')} — unsupported resolution will not be substituted`
        );
      }
      if (imageUrl && !isOwnMediaUrl(imageUrl)) {
        return fail(
          'invalid_input',
          'imageUrl must be a URL produced by this project (our own media domain)'
        );
      }
      const ratio = aspectRatio ?? ctx.getAspectLock() ?? undefined;
      /*
       * i2v 面的 `imageUrls` 就是**首帧位**,不是参考图位 —— 往里追加
       * 锚点图会把首帧变成一串图,引擎按什么理解全凭运气。所以锚点只在
       * t2v 面下发;i2v 的身份一致性由「先用锚点画好首帧」承担,这也正是
       */
      const wantedAnchors = anchorIds ?? [];
      const anchorRefs = i2v
        ? []
        : await resolveAnchorRefs(userId, storyId, wantedAnchors);
      /*
       * 锚点这一次到底作数没有,三种情况都要能分辨(审查实锤 F2 与
       * 「解析为空 ≠ 没要锚点」):i2v 面压根不下发、给了 id 却一个都没
       * 绑在本片上、真带上了。含糊其辞会让模型以为脸锁住了。
       */
      const anchorNote: string | null =
        wantedAnchors.length === 0
          ? null
          : i2v
            ? 'ignored on the image-to-video lane — the starting frame carries the identity, so bake the anchors into that frame with generate_image first'
            : anchorRefs.length === 0
              ? 'none of those anchorIds are attached to this film — nothing was applied'
              : null;
      const outcome = await submitDirectorGeneration({
        userId,
        storyId,
        /* 幂等作用域 = 本回合:上游超时后模型重发同一调用会收敛成
           duplicate(零新预留),而不是受理成第二单双份扣钱。 */
        idempotencySeed: messageId,
        shotId,
        ...(anchorRefs.length > 0 ? { referenceImageUrls: anchorRefs } : {}),
        tool: i2v ? 'animate-video' : 'create-video',
        modelSlug: model.slug,
        durationSec,
        input: {
          prompt,
          ...(i2v ? { imageUrls: [imageUrl] } : {}),
          ...(resolution ? { resolution } : {}),
          ...(generateAudio !== undefined ? { generateAudio } : {}),
          ...(ratio && (!i2v || model.aspectRatios?.includes(ratio))
            ? { aspectRatio: ratio }
            : {}),
        },
      });
      return finishShotVideo(ctx, outcome, {
        shotId,
        toolCallId,
        progressTitle: progress.title,
        /* 工具说明里承诺过「结果会告诉你锚点作数没作数」,就必须真给。 */
        extra: {
          ...(outcome.referenceImages
            ? { anchorsApplied: outcome.referenceImages }
            : {}),
          ...(anchorNote ? { anchorsNote: anchorNote } : {}),
        },
      });
    },
  };
}

/**
 * 视频单受理后的共用收尾(逐镜与分镜段同一套):记账 → 等渲染 → 失败撤账 /
 */
async function finishShotVideo(
  ctx: DirectorToolContext,
  outcome: Awaited<ReturnType<typeof submitDirectorGeneration>>,
  params: {
    shotId: string;
    toolCallId: string;
    progressTitle: string;
    extra: Record<string, unknown>;
  }
) {
  const { userId } = ctx;
  const { shotId, toolCallId } = params;
  ctx.recordSpend(outcome);
  if (!outcome.ok || !outcome.jobId) {
    return ctx.failSubmit(outcome, params.progressTitle);
  }
  const snap = await ctx.waiter.wait(
    outcome.jobId,
    ctx.budgetMs(WAIT_VIDEO_MS)
  );
  if (!snap.terminal) {
    ctx.stillRendering.add(outcome.jobId);
    return {
      ok: true as const,
      jobId: outcome.jobId,
      shotId,
      status: 'running',
      note: 'still rendering — report back; the next relay picks it up with check_generation and this jobId',
    };
  }
  if (snap.status !== 'SUCCEEDED') {
    /* 失败终态 = 内核已全额释放预留 = 这一单没花钱,账上撤掉。 */
    ctx.dropSpend(outcome.jobId);
    return fail(
      'generation_failed',
      snap.errorMessage ?? snap.error ?? snap.status
    );
  }
  const asset = assetOf(snap);
  if (!asset) return ctx.settling(outcome.jobId);
  ctx.emitMedia('video', [asset.url], {
    model: outcome.modelName,
    toolCallId,
    jobId: outcome.jobId,
  });
  const landed = await landShotVersionFromJob(
    userId,
    shotId,
    outcome.jobId,
    snap
  );
  ctx.stillRendering.add(outcome.jobId);
  return {
    ok: true as const,
    jobId: outcome.jobId,
    shotId,
    url: asset.url,
    durationMs: asset.durationMs,
    width: asset.width,
    height: asset.height,
    ...(landed
      ? {
          versionId: landed.versionId,
          active: landed.active,
          placement: landed.placement,
          activationReason: landed.activationReason,
        }
      : {}),
    ...params.extra,
  };
}

/**
 * 多图参考分镜段出片(LQW-326,ADR 0011):参考图 = 段计划里服务端解析的场景 /
 * 角色主图(图1 场景,图2 起角色,名额够再带场景多视角),提示词 = 服务端映射头 +
 * 段视频提示词,经 create-video 的参考图位(video.ref2v)出一条多镜头视频;
 * 模型 = 分镜方案所选,无参考能力在受理前失败,不预留。
 */
async function shootStoryboardSegment(
  ctx: DirectorToolContext,
  params: {
    shotId: string;
    segment: NonNullable<DirectorPlannedShot['segment']>;
    scenePlan: import('@/shared/contracts/director-scene-plan').DirectorScenePlan;
    imageUrl?: string;
    modelSlug?: string;
    resolution?: string;
    generateAudio?: boolean;
    aspectRatio?: string;
    toolCallId: string;
    progressTitle: string;
  }
) {
  const { userId, storyId, production, messageId } = ctx;
  const { shotId, segment } = params;
  if (params.imageUrl)
    return fail(
      'invalid_input',
      'Storyboard segments are generated from the scene and character reference images, not from a starting frame. Leave imageUrl unset; no job was submitted.'
    );
  if (!segment.videoPrompt)
    return fail(
      'invalid_input',
      'Write this segment’s video prompt (set_storyboard_segments with videoPrompt) before generating it; no job was submitted.'
    );
  const storyboardPlan = ctx.state0.story.storyboardPlan ?? null;
  const slug =
    storyboardPlan?.videoModelSlug ??
    production?.videoModelSlug ??
    params.modelSlug;
  if (params.modelSlug && slug && params.modelSlug !== slug)
    return fail(
      'invalid_input',
      'Use the model chosen in the storyboard plan; do not substitute another engine.'
    );
  const model = slug
    ? ctx.pools.t2v.find((entry) => entry.slug === slug)
    : undefined;
  if (!model?.reference)
    return fail(
      'unavailable',
      `${model?.name ?? slug ?? 'The selected model'} cannot generate video from reference images, so this segment cannot be shot with it. No job was submitted; ask the user to choose a reference-capable model in the storyboard plan.`
    );
  const durationSec = segment.durationSec;
  if (!model.reference.durations.includes(durationSec))
    return fail(
      'invalid_input',
      `${model.name} with reference images only shoots ${model.reference.durations.join('/')}s; this segment is ${durationSec}s. Re-save the segment with a supported length.`
    );
  const resolution =
    storyboardPlan?.resolution ?? production?.resolution ?? params.resolution;
  if (resolution && !model.reference.resolutions.includes(resolution))
    return fail(
      'invalid_input',
      `${model.name} with reference images supports ${model.reference.resolutions.join('/')} — unsupported resolution will not be substituted`
    );
  const references = segmentVideoReferences(
    segment.referenceImages ?? [],
    model.reference.maxImages,
    params.scenePlan?.continuity?.reviewedViewUrls
  );
  if (!references.ok) return fail('invalid_input', references.message);
  const ratio = params.aspectRatio ?? ctx.getAspectLock() ?? undefined;
  const quote = await getDirectorSegmentQuote(userId, storyId, shotId);
  const quotedItem = quote?.items.find(
    (item) =>
      (item.input as { directorSegment?: { shotId?: string } } | null)
        ?.directorSegment?.shotId === shotId
  );
  const frozen = (
    quotedItem?.input as {
      directorSegment?: {
        versionIds: string[];
        fingerprint: string;
        aspectRatio: string | null;
      };
    } | null
  )?.directorSegment;
  if (
    !quote ||
    quote.status !== 'confirmed' ||
    quote.id !== ctx.approvedSpendQuoteId ||
    !frozen ||
    quotedItem?.canonicalModelId !== model.slug ||
    (quotedItem.input as { resolution?: string }).resolution !== resolution ||
    frozen.fingerprint !==
      segmentFingerprint(segment, params.scenePlan, shotId) ||
    frozen.aspectRatio !== (ratio ?? null)
  )
    return fail(
      'confirmation_required',
      'This exact segment and its current settings need an approved quote. Nothing was submitted. Quote only the user-requested unfinished segments; reshoots require an explicit request.'
    );
  const generateAudio = Boolean(
    (quotedItem.input as { generateAudio?: boolean }).generateAudio
  );
  if (
    params.generateAudio !== undefined &&
    params.generateAudio !== generateAudio
  )
    return fail(
      'confirmation_required',
      'The audio setting differs from the approved quote. Quote the requested audio setting before submitting. Nothing was charged.'
    );
  const board = await getDirectorBoard(userId, storyId);
  const shot = board?.scenes
    .flatMap((scene) => scene.shots)
    .find((shot) => shot.id === shotId);
  const versions = shot?.versions
    .filter((version) => version.type === 'video')
    .map((version) => version.id)
    .sort();
  if (
    !versions ||
    JSON.stringify(versions) !== JSON.stringify(frozen.versionIds)
  )
    return fail(
      'already_generated',
      'This segment changed or received a video after the quote. Keep the existing video; only an explicit reshoot request with a new quote can replace it.'
    );
  const outcome = await submitDirectorGeneration({
    userId,
    storyId,
    idempotencySeed: `segment-quote:${quote.id}:${shotId}`,
    shotId,
    referenceImageUrls: references.urls,
    tool: 'create-video',
    modelSlug: model.slug,
    durationSec,
    input: {
      prompt: `${references.header}\n${segment.videoPrompt}`,
      ...(resolution ? { resolution } : {}),
      ...(generateAudio !== undefined ? { generateAudio } : {}),
      ...(ratio ? { aspectRatio: ratio } : {}),
    },
  });
  return finishShotVideo(ctx, outcome, {
    shotId,
    toolCallId: params.toolCallId,
    progressTitle: params.progressTitle,
    extra: {
      segment: {
        durationSec,
        references: references.urls.length,
      },
      ...(outcome.referenceImages
        ? { referencesApplied: outcome.referenceImages }
        : {}),
    },
  });
}

/** 说话人画像:人设常不写性别,自动指派音色时由调用方说明。 */
const speakerSchema = z
  .object({
    name: z
      .string()
      .min(1)
      .max(60)
      .optional()
      .describe('Speaker name; keeps one voice for that speaker across lines.'),
    gender: z.enum(['female', 'male']),
    age: z.enum(['young', 'middle_aged', 'senior']).optional(),
  })
  .describe(
    'Who is speaking, used only when a voice has to be auto-assigned. Character descriptions rarely state gender, so pass it.'
  );

export function createGenerateVoiceoverTool(
  ctx: DirectorToolContext
): DirectorToolDefinition<typeof parameters> {
  const parameters = z.object({
    text: z.string().min(1).max(4000).describe('The words to be spoken.'),
    voiceId: z
      .string()
      .optional()
      .describe(
        'Library voice id (ElevenLabs or MiniMax) or a saved My Voice id. Omit for the default narration voice — a Mandarin anchor when the text is Chinese.'
      ),
    speaker: speakerSchema
      .optional()
      .describe(
        'For a character line spoken by someone with no character card: picks a matching Chinese character voice instead of the narration anchor. Omit for narration.'
      ),
    modelSlug: z
      .string()
      .optional()
      .describe(
        "A slug from catalogue.voiceover; defaults to the voice family's main tier."
      ),
    speed: z
      .number()
      .min(0.7)
      .max(1.2)
      .optional()
      .describe('1 = natural. Above 1 is faster; the engine caps at 1.2.'),
    placeAtMs: z
      .number()
      .int()
      .min(0)
      .optional()
      .describe('Place the result on the vo track starting here.'),
    progress: progressSchema,
  });
  return {
    name: 'generate_voiceover',
    description:
      'Record a voiceover (a narration block, or one voice line) from a script. Returns the REAL measured duration in ms — measure it against the cut before you lay captions. If it runs long, re-record with a higher speed (max 1.2) or a shorter script. Pass placeAtMs to drop the finished audio onto the vo track at that millisecond using its real length. Chinese text with no voiceId gets a Mandarin news-anchor voice automatically; modelSlug picks a tier from catalogue.voiceover, but the tier family must match the voice family (a MiniMax voice on an ElevenLabs tier is a guaranteed rejection). For multi-character dialogue use generate_dialogue instead.',
    parameters,
    execute: async (
      { text, voiceId, modelSlug, speaker, speed, placeAtMs, progress },
      { toolCallId }
    ) => {
      const { userId, storyId, state0, messageId } = ctx;
      /* 音色家族路由 + 中文缺省(director-voice.ts):池是四条 TTS 档位的
         全量投影,池首 = audio.tts 主档(与旧单档行为一致)。 */
      const route = routeVoiceover(
        {
          text,
          ...(voiceId ? { voiceId } : {}),
          ...(modelSlug ? { modelSlug } : {}),
          ...(speaker ? { speaker } : {}),
        },
        state0.catalog.ttsModels
      );
      if (!route.ok) return fail('unavailable', route.message);
      const outcome = await submitDirectorGeneration({
        userId,
        storyId,
        /* 幂等作用域 = 本回合:上游超时后模型重发同一调用会收敛成
           duplicate(零新预留),而不是受理成第二单双份扣钱。 */
        idempotencySeed: messageId,
        track: 'vo',
        tool: 'create-voice-over',
        modelSlug: route.modelSlug,
        input: {
          prompt: text,
          toolParams: {
            ...(route.voiceId ? { voice: route.voiceId } : {}),
            ...(typeof speed === 'number' ? { speed } : {}),
            /* eleven 家族遇中文句附 language_code:'zh'(fal/audio.ts:117)。 */
            ...(route.languageCode ? { languageCode: route.languageCode } : {}),
          },
        },
      });
      ctx.recordSpend(outcome);
      if (!outcome.ok || !outcome.jobId) {
        return ctx.failSubmit(outcome, progress.title);
      }
      const snap = await ctx.waiter.wait(
        outcome.jobId,
        ctx.budgetMs(WAIT_TTS_MS)
      );
      if (!snap.terminal) {
        return {
          ok: true as const,
          jobId: outcome.jobId,
          status: 'running',
          note: 'still recording — check_generation with this jobId later',
        };
      }
      if (snap.status !== 'SUCCEEDED') {
        /* 失败终态 = 内核已全额释放预留 = 这一单没花钱,账上撤掉。 */
        ctx.dropSpend(outcome.jobId);
        return fail(
          'generation_failed',
          snap.errorMessage ?? snap.error ?? snap.status
        );
      }
      const asset = assetOf(snap);
      if (!asset) return ctx.settling(outcome.jobId);
      ctx.emitMedia('audio', [asset.url], {
        model: outcome.modelName,
        toolCallId,
        jobId: outcome.jobId,
      });
      const placed =
        typeof placeAtMs === 'number'
          ? await landTrackClipFromJob(
              userId,
              storyId,
              'vo',
              outcome.jobId,
              snap,
              { startMs: placeAtMs }
            )
          : null;
      ctx.stillRendering.add(outcome.jobId);
      return {
        ok: true as const,
        jobId: outcome.jobId,
        url: asset.url,
        /* 读不出来就明说 null —— 编一个时长会让字幕与导出全线错位。 */
        durationMs: asset.durationMs,
        ...(asset.durationMs === null ? { note: 'duration unknown' } : {}),
        modelSlug: route.modelSlug,
        ...(route.voiceId ? { voiceId: route.voiceId } : {}),
        ...(route.autoAssigned ? { autoAssignedVoice: true } : {}),
        ...(placed ? { clipId: placed.clipId } : {}),
        ...(typeof placeAtMs === 'number' && !placed
          ? { placementFailed: true }
          : {}),
      };
    },
  };
}

export function createGenerateDialogueTool(
  ctx: DirectorToolContext
): DirectorToolDefinition<typeof parameters> {
  const parameters = z.object({
    lines: z
      .array(
        z.object({
          anchorId: z
            .string()
            .describe('The speaking character (entityId from list_anchors).'),
          text: z.string().min(1).max(1000),
          entityVersionId: z
            .string()
            .optional()
            .describe(
              'Exact character version used by the shot; defaults to the current version.'
            ),
          locale: z
            .string()
            .min(2)
            .max(35)
            .optional()
            .describe(
              'Dialogue language such as en-US or zh-CN. Defaults to en or zh inferred from the line.'
            ),
          voiceId: z
            .string()
            .optional()
            .describe('Override the character voice for this line only.'),
          speed: z.number().min(0.7).max(1.2).optional(),
          speaker: speakerSchema.optional(),
        })
      )
      .min(1)
      .max(20),
    startAtMs: z
      .number()
      .int()
      .min(0)
      .describe('Where the first line lands on the vo track.'),
    gapMs: z.number().int().min(0).max(5000).default(300),
    addCaptions: z.boolean().default(true),
    progress: progressSchema,
  });
  return {
    name: 'generate_dialogue',
    description:
      'Record a multi-character dialogue pass: ONE TTS job per line, then each line lands on the vo track back-to-back at its REAL measured duration, and (addCaptions) a caption card over the exact same [startMs,endMs] window. anchorId is the speaking character (list_anchors); a voice already bound to the character is reused, and a Chinese line with no voice gets one assigned and bound to the character — pass speaker {gender, age} on lines so it matches the character. Billed ONE JOB PER LINE — quote lines × the per-job price before a long pass. A failed line is reported in place and never stops the batch; a line still recording when time runs out stops the batch there (later windows depend on its real duration) — collect it with check_generation and re-run the rest from nextStartMs. Returns per-line {voiceId, jobId, url, durationMs, clipId, startMs, endMs}: the timing source of truth for captions and for lipsync_shot.',
    parameters,
    execute: async (
      { lines, startAtMs, gapMs, addCaptions, progress },
      { toolCallId }
    ) => {
      const { userId, storyId, state0, messageId } = ctx;
      /* 批查实体一次:锚点必须绑在本 story(与 resolveAnchorRefs 同一判据)
         —— 模型可能把别处看到的 id 抄进来,拿别的片子的角色配音是静默串戏。 */
      const entities = (await listStoryEntities(userId, storyId)) ?? [];
      const entityById = new Map(entities.map((entity) => [entity.id, entity]));

      const results: Record<string, unknown>[] = [];
      let cursor = startAtMs;
      for (const [index, line] of lines.entries()) {
        const entity = entityById.get(line.anchorId) ?? null;
        if (!entity) {
          results.push({
            ok: false as const,
            anchorId: line.anchorId,
            error: 'unknown_anchor',
            message:
              'anchorId is not bound to this film — call list_anchors and use one of those ids',
          });
          continue;
        }
        /* 行内 > 实体绑定 > 中文自动指派(写回)。 */
        const voice = await resolveDialogueVoice({
          userId,
          text: line.text,
          frozenVoice: line.voiceId
            ? null
            : await ensureDialogueVoiceVersion(
                userId,
                entity,
                line.locale ??
                  (/[\u3400-\u9fff]/.test(line.text) ? 'zh' : 'en'),
                line.text,
                line.entityVersionId,
                line.speaker
              ),
          ...(line.voiceId ? { voiceId: line.voiceId } : {}),
          ...(line.speaker ? { speaker: line.speaker } : {}),
          entity,
        });
        /* 家族路由给的 slug 未必在活池(目录按 registry 投影,上下架是库
           里的事)—— 先精确命中,再按家族回落,都没有就如实记这一句失败。 */
        const modelSlug =
          state0.catalog.ttsModels.find((m) => m.slug === voice.modelSlug)
            ?.slug ??
          (voice.family
            ? state0.catalog.ttsModels.find(
                (m) => ttsModelFamily(m.slug) === voice.family
              )?.slug
            : state0.catalog.ttsModels[0]?.slug);
        if (!modelSlug) {
          results.push({
            ok: false as const,
            anchorId: line.anchorId,
            error: 'unavailable',
            message: `no ${voice.family ?? ''} TTS model is available in the catalogue`,
          });
          continue;
        }
        const outcome = await submitDirectorGeneration({
          userId,
          storyId,
          /* 幂等作用域 = 本回合 + 行号:同一调用的重发(上游超时)收敛成
             duplicate;同一句台词在一批里出现两次(「喂?」×2)仍是两单。 */
          idempotencySeed: `${messageId}:dialogue:${index}`,
          track: 'vo',
          tool: 'create-voice-over',
          modelSlug,
          input: dialogueGenerationInput(line.text, voice, line.speed),
        });
        ctx.recordSpend(outcome);
        if (!outcome.ok || !outcome.jobId) {
          /* 余额闸是回合级事件(落门 + 停棒),不是单句失败。 */
          if (outcome.error === 'insufficient_credits') {
            const gated = await ctx.failSubmit(outcome, progress.title);
            return { ...gated, lines: results, nextStartMs: cursor };
          }
          results.push({
            ok: false as const,
            anchorId: line.anchorId,
            error: outcome.error ?? 'upstream',
            message: outcome.message ?? 'submit failed',
          });
          continue;
        }
        const snap = await ctx.waiter.wait(
          outcome.jobId,
          ctx.budgetMs(WAIT_TTS_MS)
        );
        if (!snap.terminal) {
          ctx.stillRendering.add(outcome.jobId);
          results.push({
            ok: true as const,
            anchorId: line.anchorId,
            status: 'running',
            jobId: outcome.jobId,
            ...(voice.voiceId ? { voiceId: voice.voiceId } : {}),
            note: "still recording — later lines need this line's real duration, so the batch stops here; call check_generation, then re-run generate_dialogue for the rest with startAtMs = nextStartMs",
          });
          return {
            ok: true as const,
            lines: results,
            nextStartMs: cursor,
            interrupted: true,
          };
        }
        if (snap.status !== 'SUCCEEDED') {
          /* 失败终态 = 内核已全额释放预留 = 这一单没花钱,账上撤掉。 */
          ctx.dropSpend(outcome.jobId);
          results.push({
            ok: false as const,
            anchorId: line.anchorId,
            jobId: outcome.jobId,
            error: 'generation_failed',
            message: snap.errorMessage ?? snap.error ?? snap.status,
          });
          continue;
        }
        const asset = assetOf(snap);
        if (!asset || asset.durationMs === null) {
          /* 时长读不出来就**不能顺排**(编一个 = 字幕与导出全线错位),
             与 running 同处置:记进 stillRendering,把交接说清楚。 */
          ctx.stillRendering.add(outcome.jobId);
          results.push({
            ok: true as const,
            anchorId: line.anchorId,
            status: 'settling',
            jobId: outcome.jobId,
            ...(asset ? { url: asset.url } : {}),
            note: 'the line recorded but its real duration is not readable yet — the batch stops here; check_generation, then lay the rest from nextStartMs',
          });
          return {
            ok: true as const,
            lines: results,
            nextStartMs: cursor,
            interrupted: true,
          };
        }
        ctx.emitMedia('audio', [asset.url], {
          model: outcome.modelName,
          toolCallId,
          jobId: outcome.jobId,
        });
        const { startMs, endMs } = measuredDialogueWindow(
          cursor,
          asset.durationMs
        );
        const placed = await landTrackClipFromJob(
          userId,
          storyId,
          'vo',
          outcome.jobId,
          snap,
          { startMs, endMs }
        );
        /* 字幕与配音同窗:[startMs,endMs] 就是这一句的真实窗(复用
           runTimelineCommands 同层的契约 + createDirectorClip)。台词超长
           500(契约上限)时字幕落不了就如实标注,不截断台词。 */
        let captionClipId: string | null = null;
        if (addCaptions) {
          const captionInput = DirectorClipCreateInput.safeParse({
            track: 'captions',
            kind: 'text',
            text: line.text,
            timelineStartMs: startMs,
            durationMs: endMs - startMs,
          });
          if (captionInput.success) {
            captionClipId = await createDirectorClip(
              userId,
              storyId,
              captionInput.data
            );
          }
        }
        cursor = endMs + gapMs;
        ctx.stillRendering.add(outcome.jobId);
        results.push({
          ok: true as const,
          anchorId: line.anchorId,
          ...(voice.voiceId
            ? { voiceId: voice.voiceId, voiceName: voice.voiceName }
            : {}),
          ...(voice.assigned ? { voiceAssigned: true } : {}),
          jobId: outcome.jobId,
          url: asset.url,
          durationMs: asset.durationMs,
          startMs,
          endMs,
          ...(placed ? { clipId: placed.clipId } : { placementFailed: true }),
          ...(addCaptions
            ? captionClipId
              ? { captionClipId }
              : { captionFailed: true }
            : {}),
        });
      }
      return { ok: true as const, lines: results, nextStartMs: cursor };
    },
  };
}

export function createGenerateMusicTool(
  ctx: DirectorToolContext
): DirectorToolDefinition<typeof parameters> {
  const parameters = z.object({
    prompt: z.string().min(1).max(2000),
    placeAtMs: z.number().int().min(0).optional(),
    progress: progressSchema,
  });
  return {
    name: 'generate_music',
    description:
      'Generate an instrumental score bed from a mood description. Returns its real duration in ms. Pass placeAtMs to drop it onto the bgm track at that millisecond.',
    parameters,
    execute: async ({ prompt, placeAtMs, progress }, { toolCallId }) => {
      const { userId, storyId, state0, messageId } = ctx;
      const model = state0.catalog.music;
      if (!model) return fail('unavailable', 'no music model is available');
      const outcome = await submitDirectorGeneration({
        userId,
        storyId,
        /* 幂等作用域 = 本回合:上游超时后模型重发同一调用会收敛成
           duplicate(零新预留),而不是受理成第二单双份扣钱。 */
        idempotencySeed: messageId,
        track: 'bgm',
        tool: 'create-music',
        modelSlug: model.slug,
        input: { prompt },
      });
      ctx.recordSpend(outcome);
      if (!outcome.ok || !outcome.jobId) {
        return ctx.failSubmit(outcome, progress.title);
      }
      const snap = await ctx.waiter.wait(
        outcome.jobId,
        ctx.budgetMs(WAIT_MUSIC_MS)
      );
      if (!snap.terminal) {
        return {
          ok: true as const,
          jobId: outcome.jobId,
          status: 'running',
          note: 'still generating — check_generation with this jobId later',
        };
      }
      if (snap.status !== 'SUCCEEDED') {
        /* 失败终态 = 内核已全额释放预留 = 这一单没花钱,账上撤掉。 */
        ctx.dropSpend(outcome.jobId);
        return fail(
          'generation_failed',
          snap.errorMessage ?? snap.error ?? snap.status
        );
      }
      const asset = assetOf(snap);
      if (!asset) return ctx.settling(outcome.jobId);
      ctx.emitMedia('audio', [asset.url], {
        model: outcome.modelName,
        toolCallId,
        jobId: outcome.jobId,
      });
      const placed =
        typeof placeAtMs === 'number'
          ? await landTrackClipFromJob(
              userId,
              storyId,
              'bgm',
              outcome.jobId,
              snap,
              { startMs: placeAtMs }
            )
          : null;
      ctx.stillRendering.add(outcome.jobId);
      return {
        ok: true as const,
        jobId: outcome.jobId,
        url: asset.url,
        durationMs: asset.durationMs,
        ...(asset.durationMs === null ? { note: 'duration unknown' } : {}),
        ...(placed ? { clipId: placed.clipId } : {}),
        ...(typeof placeAtMs === 'number' && !placed
          ? { placementFailed: true }
          : {}),
      };
    },
  };
}

export function createLipsyncShotTool(
  ctx: DirectorToolContext
): DirectorToolDefinition<typeof parameters> {
  const parameters = z.object({
    shotId: z.string(),
    audioUrl: z.string().url(),
    modelSlug: z
      .string()
      .optional()
      .describe(
        'A slug from catalogue.lipSync; default: sync-lipsync-v3 for a video source, kling-avatar for a still.'
      ),
    toolParams: z
      .record(z.string(), z.unknown())
      .optional()
      .describe(
        'Engine options, e.g. {resolution:"720p"|"1080p"} for omnihuman-1.5 (1080p caps the audio at 30s) or {videoMode:"pro"}.'
      ),
    audioTrack: z.enum(['vo', 'baked']).default('vo'),
    audioOffsetMs: z
      .number()
      .int()
      .min(0)
      .max(60_000)
      .optional()
      .describe(
        'Dialogue onset within the source video. Omit to infer from matching VO and video clips; short audio is padded with silence automatically, never re-record it just to meet a duration floor.'
      ),
    progress: progressSchema,
  });
  return {
    name: 'lipsync_shot',
    description:
      'Lip-sync a shot to an audio clip. The server resolves original footage behind the active version, stripping earlier lip-sync layers (a rendered video for sync-lipsync-v3 / kling-lipsync-v1, a still frame for kling-avatar / creatify-aurora / omnihuman-1.5) — you never pass the source URL. audioUrl must be a URL a generate_dialogue / generate_voiceover call returned. Billed PER SECOND of the result; the server measures both durations, you never quote them. ' +
      'audioTrack: "vo" (the default) = the voice lives on the vo track, so this shot\'s baked-in audio is muted (its video-track clips get volume 0) — never ship both, that is double voice. "baked" = keep the shot\'s own audio; use it only when no vo clip covers this shot. ' +
      'Each on-screen shot uses one complete dialogue recording. If still running, check_generation collects it. Follow active/placement: reviewed footage is protected and a new result may be saved as a candidate instead of replacing the cut.',
    parameters,
    execute: async (
      {
        shotId,
        audioUrl,
        modelSlug,
        toolParams,
        audioTrack,
        audioOffsetMs,
        progress,
      },
      { toolCallId }
    ) => {
      const { userId, storyId, production, state0, messageId } = ctx;
      /* 源片只信服务端读盘:模型给的源 URL 不作数(激活版随时可能被切走,
         拿旧 URL 对完口型落成新版本 = 静默错位)。 */
      const board = await getDirectorBoard(userId, storyId);
      if (!board) return fail('not_found', 'story not found');
      const shot = board.scenes
        .flatMap((scene) => scene.shots)
        .find((entry) => entry.id === shotId);
      if (!shot) return fail('not_found', `unknown shot ${shotId}`);
      const active =
        shot.versions.find((v) => v.id === shot.activeVersionId) ?? null;
      if (!active?.resourceUrl) {
        return fail(
          'invalid_input',
          'this shot has no active version — render it (or lock a frame) first'
        );
      }
      const planned = await validateDirectorPlannedShot(
        userId,
        storyId,
        shotId,
        {
          operation: 'lipsync',
          requirePlan: Boolean(production),
          audioUrl,
        }
      );
      if (!planned.ok) return fail('scene_plan', planned.message);
      const sourceResolution = await resolveDirectorLipSyncSource({
        userId,
        versionId: active.id,
      });
      if (!sourceResolution.ok)
        return fail(sourceResolution.code, sourceResolution.message);
      const source = sourceResolution.source;
      const sourceType = source.type === 'video' ? 'video' : 'image';
      if (!isOwnMediaUrl(audioUrl)) {
        return fail(
          'invalid_input',
          'audioUrl must be a URL a generate_* tool returned (our own media domain)'
        );
      }
      /* 两段时长都服务端自算:音频走 media_asset 落库时的探测值,源片走
         激活版本的 metadata —— 按秒计价的单不收模型编的秒数。 */
      let audioSeconds = await probeOwnAudioSeconds(userId, audioUrl);
      if (audioSeconds === null) {
        return fail(
          'invalid_input',
          "the audio's real duration is unknown (it is not an asset this user generated) — a per-second lip-sync job cannot be billed without it"
        );
      }
      const sourceMeta =
        source.resourceMetadata as DirectorResourceMetadata | null;
      const videoSeconds =
        sourceType === 'video' &&
        typeof sourceMeta?.duration === 'number' &&
        sourceMeta.duration > 0
          ? sourceMeta.duration
          : null;
      if (sourceType === 'video' && videoSeconds === null) {
        return fail(
          'invalid_input',
          "the source video's duration is unknown — cannot bill a per-second lip-sync job without it"
        );
      }

      const pool = state0.catalog.lipsync;
      const slug =
        modelSlug ?? defaultLipSyncModel(sourceType, pool, Boolean(production));
      const model = slug
        ? pool.find((entry) => entry.slug === slug)
        : undefined;
      if (!model) {
        return fail(
          'unavailable',
          modelSlug
            ? `${modelSlug} is not in the lip-sync pool`
            : 'no lip-sync model is available right now'
        );
      }
      /* 输入形不匹配在表单闸之前先拦:给 video+audio 模型喂静帧(或反
         过来)是供应商侧必 422 而钱已扣的组合,这里要说人话。 */
      const modelLane = LIPSYNC_CONSTRAINTS[model.slug]?.lane;
      const sourceLane = sourceType === 'video' ? 'video+audio' : 'image+audio';
      if (modelLane && modelLane !== sourceLane) {
        return fail(
          'invalid_input',
          `${model.slug} takes a ${modelLane === 'video+audio' ? 'video' : 'still image'} source, but this shot's active version is ${sourceType === 'video' ? 'a video' : 'a still'} — pick a ${sourceLane} model from catalogue.lipSync`
        );
      }
      /* omnihuman 的 resolution 是一等字段(方言读 req.resolution,不是
         toolParams)—— 从 toolParams 抬上来,约束闸也按它收窄。 */
      const resolution =
        typeof toolParams?.resolution === 'string'
          ? toolParams.resolution
          : undefined;
      const extraParams = { ...(toolParams ?? {}) };
      delete extraParams.resolution;
      let preparedAudioUrl = audioUrl;
      if (sourceType === 'image') {
        const measuredAudioMs = audioSeconds * 1000;
        const line = planned.planned
          ? planned.plan.audio.find(
              (item) =>
                item.url === audioUrl &&
                planned.shot.dialogueClipIds.includes(item.clipId)
            )
          : undefined;
        const imageTimeline = (await listDirectorClips(userId, storyId)) ?? [];
        const imageClips = imageTimeline.filter(
          (clip) => clip.kind === 'shot' && clip.shotId === shotId
        );
        const imageVoices = imageTimeline.filter(
          (clip) =>
            clip.trackId === directorTrackId(storyId, 'vo') &&
            clip.resourceUrl === audioUrl
        );
        const misalignedImageVoice = imageClips.some((picture) =>
          imageVoices.some(
            (voice) =>
              voice.timelineStartMs >= picture.timelineStartMs &&
              voice.timelineStartMs <
                picture.timelineStartMs +
                  directorClipDurationMs(picture, measuredAudioMs) &&
              (voice.timelineStartMs !== picture.timelineStartMs ||
                (voice.sourceInMs ?? 0) !== 0 ||
                voice.speed !== 1 ||
                Math.abs(
                  directorClipDurationMs(voice, measuredAudioMs) -
                    measuredAudioMs
                ) > 50)
          )
        );
        if (
          misalignedImageVoice ||
          (audioOffsetMs ?? 0) !== 0 ||
          (planned.planned && line && line.startMs !== planned.shot.startMs) ||
          imageClips.some(
            (clip) => (clip.sourceInMs ?? 0) !== 0 || clip.speed !== 1
          )
        ) {
          return fail(
            'invalid_input',
            'Image-driven lip-sync starts with the dialogue. Align it to the shot start or create a video base before adding a dialogue offset or source trim; no credits reserved.'
          );
        }
      }
      if (sourceType === 'video' && videoSeconds !== null) {
        let offsetMs = audioOffsetMs;
        const plannedAudio = planned.planned
          ? planned.plan.audio.find(
              (line) =>
                line.url === audioUrl &&
                planned.shot.dialogueClipIds.includes(line.clipId)
            )
          : undefined;
        const plannedOffsetMs =
          planned.planned && plannedAudio
            ? plannedAudio.startMs - planned.shot.startMs
            : undefined;
        let plannedSourceOffsetMs = plannedOffsetMs;
        {
          const clips = (await listDirectorClips(userId, storyId)) ?? [];
          const windows = clips.filter(
            (clip) => clip.kind === 'shot' && clip.shotId === shotId
          );
          const offsets = new Set<number>();
          const plannedSourceOffsets = new Set<number>();
          for (const window of windows) {
            if (
              planned.planned &&
              plannedOffsetMs !== undefined &&
              window.timelineStartMs === planned.shot.startMs
            ) {
              if (window.speed !== 1)
                return fail(
                  'scene_plan',
                  'On-screen dialogue requires normal picture playback speed before lip-sync.'
                );
              plannedSourceOffsets.add(
                (window.sourceInMs ?? 0) + plannedOffsetMs
              );
            }
            const end =
              window.timelineStartMs +
              directorClipDurationMs(window, videoSeconds * 1000);
            for (const voice of clips.filter(
              (clip) =>
                clip.trackId === directorTrackId(storyId, 'vo') &&
                clip.resourceUrl === audioUrl &&
                clip.timelineStartMs >= window.timelineStartMs &&
                clip.timelineStartMs < end
            )) {
              if (
                (voice.sourceInMs ?? 0) !== 0 ||
                voice.speed !== 1 ||
                Math.abs(
                  directorClipDurationMs(voice, audioSeconds * 1000) -
                    audioSeconds * 1000
                ) > 50 ||
                window.speed !== 1
              )
                return fail(
                  'invalid_input',
                  'A trimmed or retimed dialogue clip needs explicit source alignment before lip-sync.'
                );
              offsets.add(
                voice.timelineStartMs -
                  window.timelineStartMs +
                  (window.sourceInMs ?? 0)
              );
            }
          }
          if (offsets.size > 1)
            return fail(
              'invalid_input',
              'This shot is used with different dialogue offsets. Split the instances before lip-sync.'
            );
          if (plannedSourceOffsets.size > 1)
            return fail(
              'scene_plan',
              'Multiple source windows conflict with the saved shot. Split the instances before lip-sync.'
            );
          plannedSourceOffsetMs =
            [...plannedSourceOffsets][0] ?? plannedOffsetMs;
          offsetMs ??= [...offsets][0] ?? plannedSourceOffsetMs ?? 0;
          if (offsets.size === 1 && offsetMs !== [...offsets][0])
            return fail(
              'invalid_input',
              'Explicit audio offset differs from the current picture and dialogue edit.'
            );
        }
        if (
          plannedSourceOffsetMs !== undefined &&
          offsetMs !== plannedSourceOffsetMs
        ) {
          return fail(
            'scene_plan',
            'Dialogue offset differs from the saved scene plan. Align the cut and save the plan before lip-sync; no job was submitted.'
          );
        }
        const prepared = await prepareDirectorLipSyncAudio({
          userId,
          versionId: source.id,
          audioUrl,
          modelSlug: model.slug,
          videoSeconds,
          offsetMs,
          maxWaitMs: ctx.budgetMs(90_000),
          signal: ctx.signal,
        });
        if (!prepared.ok) return fail('source_preparation', prepared.message);
        preparedAudioUrl = prepared.url;
        audioSeconds = prepared.durationSeconds;
      }
      const gate = computeLipsyncDuration({
        slug: model.slug,
        audioSeconds,
        ...(videoSeconds !== null ? { videoSeconds } : {}),
        ...(resolution ? { resolution } : {}),
      });
      if (!gate.ok) return fail('invalid_input', gate.message);

      let sourceUrl = source.resourceUrl;
      if (sourceType === 'video') {
        const prepared = await prepareDirectorLipSyncVideo({
          userId,
          versionId: source.id,
          modelSlug: model.slug,
          maxWaitMs: ctx.budgetMs(90_000),
          signal: ctx.signal,
        });
        if (!prepared.ok) return fail('source_preparation', prepared.message);
        sourceUrl = prepared.url;
      }
      {
        const current = await getDirectorBoard(userId, storyId);
        const currentShot = current?.scenes
          .flatMap((scene) => scene.shots)
          .find((entry) => entry.id === shotId);
        if (currentShot?.activeVersionId !== active.id)
          return fail(
            'source_changed',
            'The active source changed during preparation; no lip-sync credits were reserved. Read the shot again.'
          );
      }

      const outcome = await submitDirectorGeneration({
        userId,
        storyId,
        shotId,
        /* 幂等作用域 = 本回合:上游超时后模型重发同一调用会收敛成
           duplicate(零新预留),而不是受理成第二单双份扣钱。 */
        idempotencySeed: messageId,
        tool: 'lip-sync',
        modelSlug: model.slug,
        durationSec: gate.durationSec,
        input: {
          ...(sourceType === 'video'
            ? { videoUrl: sourceUrl }
            : { imageUrl: source.resourceUrl }),
          audioUrl: preparedAudioUrl,
          ...(resolution ? { resolution } : {}),
          toolParams: {
            ...extraParams,
            directorSourceVersionId: active.id,
            directorPictureSourceVersionId: source.id,
            directorAudioTrack: audioTrack,
          },
        },
      });
      ctx.recordSpend(outcome);
      if (!outcome.ok || !outcome.jobId) {
        return ctx.failSubmit(outcome, progress.title);
      }
      const snap = await ctx.waiter.wait(
        outcome.jobId,
        ctx.budgetMs(WAIT_LIPSYNC_MS)
      );
      if (!snap.terminal) {
        ctx.stillRendering.add(outcome.jobId);
        return {
          ok: true as const,
          jobId: outcome.jobId,
          shotId,
          status: 'running',
          note: 'still syncing — reconcile lands the new version on this shot automatically; collect it with check_generation',
        };
      }
      if (snap.status !== 'SUCCEEDED') {
        /* 失败终态 = 内核已全额释放预留 = 这一单没花钱,账上撤掉。 */
        ctx.dropSpend(outcome.jobId);
        return fail(
          'generation_failed',
          snap.errorMessage ?? snap.error ?? snap.status
        );
      }
      const asset = assetOf(snap);
      if (!asset) return ctx.settling(outcome.jobId);
      ctx.emitMedia('video', [asset.url], {
        model: outcome.modelName,
        toolCallId,
        jobId: outcome.jobId,
      });
      const landed = await landShotVersionFromJob(
        userId,
        shotId,
        outcome.jobId,
        snap
      );
      ctx.stillRendering.add(outcome.jobId);
      return {
        ok: true as const,
        jobId: outcome.jobId,
        shotId,
        url: asset.url,
        durationMs: asset.durationMs,
        modelSlug: model.slug,
        ...(landed
          ? {
              versionId: landed.versionId,
              active: landed.active,
              placement: landed.placement,
              activationReason: landed.activationReason,
            }
          : {}),
      };
    },
  };
}

export function createCheckGenerationTool(
  ctx: DirectorToolContext
): DirectorToolDefinition<typeof parameters> {
  const parameters = z.object({
    jobIds: z.array(z.string()).min(1).max(20),
    wait: z
      .boolean()
      .optional()
      .describe(
        'true = block until they finish or this turn runs out of time. Prefer this over checking, continuing, and checking again — each continue costs a turn.'
      ),
    progress: progressSchema,
  });
  return {
    name: 'check_generation',
    description:
      "Look up jobs you left running (from an earlier turn or an earlier step). Returns each job's state plus the finished asset URL and real duration. Pictures that finished are landed onto their shots automatically; lip-sync jobs likewise land their finished version on the shot by themselves (reconcile) — no manual placement. Other finished AUDIO is not placed for you — take the returned url and add_clip it onto the bgm or vo track yourself.",
    parameters,
    execute: async ({ jobIds, wait }) => {
      /* 同一个回合级轮询器:等 N 单和等 1 单花的是同样的查询预算
         (每 tick 一条 SQL 查全部),所以这里放心并发等。 */
      const snaps = wait
        ? await Promise.all(
            /* 短回合纪律:这里也只给 45s 窗 —— 等不到就把 jobId 留在
               stillRendering 里,让接力棒按 resumeAfterMs 歇够再回来。 */
            jobIds.map((jobId) =>
              ctx.waiter.wait(jobId, ctx.budgetMs(WAIT_TTS_MS))
            )
          )
        : await ctx.waiter.peek(jobIds);
      for (const snap of snaps) {
        if (snap.terminal) ctx.stillRendering.delete(snap.jobId);
        else ctx.stillRendering.add(snap.jobId);
      }
      if (snaps.some((snap) => snap.status === 'SUCCEEDED')) {
        /* 上一回合留下的镜头版本在这里补落 —— 复用已在生产跑的对账口,
           它按 job_id 幂等,重复调用不会造重复版本。 */
        await reconcileDirectorGenerations(ctx.userId, ctx.storyId).catch(
          () => null
        );
      }
      return {
        ok: true as const,
        jobs: snaps.map((snap) => ({
          jobId: snap.jobId,
          state: snap.status,
          done: snap.terminal,
          error: snap.error,
          ...(snap.errorMessage ? { errorMessage: snap.errorMessage } : {}),
          assets: snap.assets.map((asset) => ({
            url: asset.url,
            durationMs: asset.durationMs,
            width: asset.width,
            height: asset.height,
          })),
        })),
      };
    },
  };
}
