/**
 * 视频域 creation forms —— 两个可提交的面:`animate-video`(图生视频)与
 * `create-video`(文生视频)。
 *
 * 与 `image-forms.ts` 同一形状:纯函数、名录由调用方注入(生产从 registry
 * 投影取,单测喂 fixture),上/下架改数据库不改本文件。
 *
 * 两批表单共用同一份模型名录,但**不共用提交体**:i2v 面必须有源图(它就是
 * 资产库 `Use ⌄ → Image to video` 的落点),t2v 面连 `image_url` 这个键都不能
 * 出现在载荷里。用一个可空的 imageUrl 把两件事揉成一张表单,代价是从 lane 到
 * 适配器每一层都要再判一次「这单到底有没有图」;分成两批,capability 在注册期
 * 就定死,下游只按字段办事。
 *
 * Video Suite 其余 12 面(Smart Shot / VFX / Lip-Sync …)**不在这里注册**:
 * executor 的 video lane 没有视频输入 / 音频输入 / 遮罩通道,那些面的 Generate
 * 恒 disabled(video-suite/types.ts 的 `capability` 缺省即闸)。接上供应商能力
 * 的那天再往这里加批次 —— 宁可按钮不能点,也不做点了必失败的假提交。
 */
import { z } from 'zod';

import {
  VCUBE_UPSCALE_FRAME_RATES,
  VCUBE_UPSCALE_RESOLUTIONS,
} from '@/shared/blocks/image-suite/video-decor';
import { DUB_LANGUAGE_CODES } from '@/shared/contracts/dub-languages';
import { validateMinimaxVideoContent } from '@/shared/contracts/minimax-h3';
import {
  applyBrandKitToPrompt,
  BrandKitSubmission,
} from '@/shared/models/brand-kit-selection';
import {
  composeVariant,
  creditsForVariant,
  frameRateOf,
} from '@/shared/models/price-variant';
import {
  defaultResolutionOf,
  type VideoModel,
  type VideoToolModel,
} from '@/shared/models/video-catalog';
import { matchResolution } from '@/shared/models/video-resolution';

import type { CreationFormDef } from './types';

const AnimateVideoInput = z.looseObject({
  tool: z.literal('animate-video'),
  prompt: z.string().default(''),
  /** 源图。首图即起始帧 —— 顺序即语义,与 edit-image 同款约定。 */
  imageUrls: z.array(z.string()).min(1),
  /** 秒。端点方言(整数 vs "8s")由适配器翻译,提交面一律用秒。
   *  下限 1:grok 的 i2v/t2v 收 1..15;上限 30:seedance-2.5 收 4..30
   *  (2026-08-19 OpenAPI 复核);真正的逐模型收口在 cappedParams,这里
   *  只是形状闸。 */
  duration: z.number().int().min(1).max(30).optional(),
  resolution: z.string().optional(),
  /**
   * 宽高比(2026-08-31 起 i2v 面也有这一位)。值域收口到**该模型的 i2v 枚举**
   * 在 resolve:没登记 i2vAspectRatios 的模型一律剥掉这个键(那批端点没有
   * aspect_ratio 字段,送了是 422)。
   */
  aspectRatio: z.string().optional(),
  generateAudio: z.boolean().optional(),
});

/**
 * prompt 在这里是**必填**(i2v 那批可空):图生视频没有提示词还有一张源图能
 * 决定画面,文生视频空提示词就是拿用户的积分换一段噪声。
 */
const CreateVideoInput = z.looseObject({
  tool: z.literal('create-video'),
  prompt: z.string().min(1),
  visualReferences: z.array(z.string()).optional(),
  /** 与 i2v 那批同口径:秒,方言翻译在适配器层(上下限同上)。 */
  duration: z.number().int().min(1).max(30).optional(),
  resolution: z.string().optional(),
  /**
   * 宽高比(2026-08-18 Output 浮层通电)。t2v 独有 —— i2v 的画幅由起始帧
   * 决定,i2v 表单在 resolve 里显式剥掉这个键(wan i2v 端点没有该字段,
   * 送了是 422)。值收口到模型枚举在 resolve(cappedAspect)。
   */
  aspectRatio: z.string().optional(),
  generateAudio: z.boolean().optional(),
});

/**
 * 时长/分辨率收口到模型档位(服务端闸)。UI 只摆合法档,但直接打 API 的
 * 请求也必须兜住:一个端点枚举外的 duration 是 422 终态失败,而那一单
 * 用户已经付过钱了。
 */
function cappedParams(
  input: Record<string, unknown>,
  model: VideoModel,
  /**
   * 带参考图(t2v 走 ref2v 端点):分辨率与时长换成参考图通道登记的值域
   * (VideoReferenceSupport.resolutions / durations —— Veo 3.1 的参考图端点只收 8s)。
   */
  withReferences = false
): { duration: number; resolution: string | undefined } {
  const support = withReferences ? model.referenceVideo : undefined;
  const minimaxEngine =
    model.slug === 'minimax-h3' || support?.engine === 'minimax-h3';
  const modelResolutions: readonly string[] =
    support?.resolutions ?? model.resolutions;
  const rawResolution =
    typeof input.resolution === 'string' ? input.resolution : '';
  // 空档位表 = 端点没有 resolution 字段(kling 全系 / hailuo-2.3 / gemini,
  // 0046 批)—— 返回 undefined,resolve 侧不落键(未知字段是 422)。
  const matchedResolution = matchResolution(modelResolutions, rawResolution);
  if (minimaxEngine && rawResolution && !matchedResolution) {
    // H3 的 768P/2K 是官方枚举;静默换成 720P 或另一端默认档会让用户
    // 拿到与所选档不符的片子。在受理/扣费前拒绝。
    throw new Error(
      `MiniMax H3 supports ${modelResolutions.join(' / ')}; ${rawResolution} is not a valid resolution.`
    );
  }
  const resolution =
    matchedResolution ??
    defaultResolutionOf(modelResolutions, model.resolutionDefault);

  /*
   * 时长值域按「带图 → 参考图通道的档」「分辨率 → 该档允许的时长」两道收窄
   * (LQW-74:Veo 3.1 带图只收 8s、4K 只能 8s)。与面板 Duration 节同一份声明,
   * /rpc 直打也绕不过。收窄后为空(声明互斥,不该发生)时回落模型全档。
   */
  const byResolution = resolution
    ? model.durationsByResolution?.[resolution.toLowerCase()]
    : undefined;
  const narrowed = (support?.durations ?? model.durations).filter(
    (item) => !byResolution || byResolution.includes(item)
  );
  const durations = narrowed.length > 0 ? narrowed : model.durations;
  const rawDuration =
    typeof input.duration === 'number' ? Math.round(input.duration) : NaN;
  if (
    minimaxEngine &&
    typeof input.duration === 'number' &&
    (!Number.isInteger(input.duration) ||
      !durations.includes(input.duration as number))
  ) {
    // 官方 H3 是整数 4–15s;不再静默 clamp 成首项。
    throw new Error(
      `MiniMax H3 duration must be an integer between ${Math.min(...durations)} and ${Math.max(...durations)} seconds.`
    );
  }
  const duration = durations.includes(rawDuration)
    ? rawDuration
    : durations[0];

  return { duration, resolution };
}

/**
 * 音轨键。端点没有 `generate_audio` 字段的模型**绝不下发该键**(未知字段
 * 422),所以返回的是「这个键在不在」而不是一个布尔值 —— 两批表单共用同一份
 * 判断,免得哪天只改了一边。
 */
function audioParam(
  input: Record<string, unknown>,
  model: VideoModel
): { generate_audio?: boolean } {
  if (!model.audio) return {};
  return {
    generate_audio:
      typeof input.generateAudio === 'boolean' ? input.generateAudio : true,
  };
}

/**
 * 按秒模型的估价:每秒积分按「分辨率 + 音轨」的档取(creditsForVariant,与内核
 * pickVariantPrice 同一份规则),× cappedParams 收口后的秒数。'job' 模型按次全价。
 */
function estimateSeconds(
  input: Record<string, unknown>,
  model: VideoModel,
  withReferences = false
): number {
  if (model.unit !== 'second') return model.credits;
  const capped = cappedParams(input, model, withReferences);
  const audio = audioParam(input, model).generate_audio;
  return (
    creditsForVariant(model, composeVariant(capped.resolution, audio)) *
    capped.duration
  );
}

function animateVideoForm(model: VideoModel): CreationFormDef {
  return {
    formId: `animate-video:${model.slug}`,
    mediaInputs: {
      image: {
        field: 'imageUrls',
        array: true,
        max: model.endFrame === false ? 1 : 2,
      },
    },
    tool: 'animate-video',
    model: model.slug,
    inputSchema: AnimateVideoInput,
    resolve: (input) => {
      const { duration, resolution } = cappedParams(input, model);
      /*
       * aspectRatio 先从 forwarded 里剥掉,再按**这条模型的 i2v 枚举**收口
       * 放回去(2026-08-31)。
       *
       * 此前是一律剥掉,理由写着「画幅由起始帧决定」—— 那条到今天只对一半:
       * wan / kling 那批 i2v 端点确实没有 aspect_ratio(送了就是 422),但
       * seedance-2.0 家族 / FLUX 3 / Gemini Omni Flash / Veo 3.1 的 i2v 端点
       * 「装饰表登记了没有」:没登记的照旧剥干净。
       */
      const { aspectRatio: rawAspectRatio, ...forwarded } = input;
      const allowedAspects = model.i2vAspectRatios ?? [];
      const aspectRatio =
        typeof rawAspectRatio === 'string' &&
        allowedAspects.includes(rawAspectRatio)
          ? rawAspectRatio
          : undefined;
      return {
        capability: 'video.i2v',
        canonicalModelId: model.slug,
        input: {
          ...forwarded,
          duration,
          resolution,

          imageUrl: Array.isArray(input.imageUrls)
            ? input.imageUrls[0]
            : undefined,
          ...(model.endFrame !== false &&
          Array.isArray(input.imageUrls) &&
          typeof input.imageUrls[1] === 'string' &&
          input.imageUrls[1]
            ? { endImageUrl: input.imageUrls[1] }
            : {}),
          ...(aspectRatio ? { aspectRatio } : {}),
          ...audioParam(input, model),
        },
      };
    },
    // 时长档模型按秒计价(model_price.unit='second',迁移 0049):价签 =
    // 每秒积分 × cappedParams 收口后的秒数,与内核 billableSeconds 读同一个
    // resolve 后 duration —— 账实一致。unit='job' 的模型仍按次全价。
    // 每秒积分按档取(0082 / 0084):与内核 billingVariant 同一只 composeVariant
    // 拼键(分辨率 + 音轨),Director 的预算闸与 /rpc 直打的估价才不会拿
    // fail-closed 的上界去挡人。
    estimateCredits: (input) => estimateSeconds(input, model),
  };
}

function createVideoForm(model: VideoModel): CreationFormDef {
  const referenceUrls = (input: Record<string, unknown>): string[] => {
    const visual = Array.isArray(input.visualReferences)
      ? input.visualReferences
      : [];
    return (
      visual.length > 0
        ? visual
        : Array.isArray(input.imageUrls)
          ? input.imageUrls
          : []
    ) as string[];
  };
  const imagesSchema = model.referenceVideo
    ? z.array(z.string().url()).max(model.referenceVideo.maxImages)
    : z.array(z.never()).max(0);
  // 视频 / 音频参考:只有登记了上限的模型收这两个键。
  const mediaSchema = (max: number | undefined) =>
    max ? z.array(z.string().url()).max(max) : z.array(z.never()).max(0);
  const inputSchema = CreateVideoInput.extend({
    visualReferences: imagesSchema.optional(),
    imageUrls: imagesSchema.optional(),
    videoReferences: mediaSchema(model.referenceVideo?.maxVideos).optional(),
    audioReferences: mediaSchema(model.referenceVideo?.maxAudios).optional(),
    /*
     * 品牌套件:只有面上带 `From Brand Kit` 的模型收
     * 内容全是提示词素材,服务端只信形状。
     */
    brandKit: model.brandKit ? BrandKitSubmission.optional() : z.undefined(),
  });
  return {
    formId: `create-video:${model.slug}`,
    tool: 'create-video',
    model: model.slug,
    inputSchema,
    ...(model.referenceVideo
      ? {
          referenceImages: {
            field: 'visualReferences',
            aliases: ['imageUrls'],
            max: model.referenceVideo.maxImages,
          },
          mediaInputs: {
            ...((model.referenceVideo.maxVideos ?? 0) > 0
              ? {
                  video: {
                    field: 'videoReferences',
                    array: true,
                    max: model.referenceVideo.maxVideos,
                  },
                }
              : {}),
            ...((model.referenceVideo.maxAudios ?? 0) > 0
              ? {
                  audio: {
                    field: 'audioReferences',
                    array: true,
                    max: model.referenceVideo.maxAudios,
                  },
                }
              : {}),
          },
        }
      : {}),
    resolve: (input) => {
      const references = referenceUrls(input);
      const videoRefs = (
        Array.isArray(input.videoReferences) ? input.videoReferences : []
      ) as string[];
      const audioRefs = (
        Array.isArray(input.audioReferences) ? input.audioReferences : []
      ) as string[];
      const anyRefs =
        references.length + videoRefs.length + audioRefs.length > 0;
      if (
        references.length > 0 &&
        (!model.referenceVideo ||
          references.length > model.referenceVideo.maxImages)
      ) {
        throw new Error(
          'This model cannot accept that many reference images. Choose a reference-capable model.'
        );
      }
      /*
       * 视频 / 音频参考的闸:三类合计
       * ≤ maxTotal;只有音频没有图/视频端点会拒("At least one reference image or
       * video is required")—— 在这里拦下,别让用户付了钱再吃 422。
       */
      const support = model.referenceVideo;
      if (
        (videoRefs.length > 0 || audioRefs.length > 0) &&
        (!support?.maxVideos || !support.maxAudios)
      ) {
        throw new Error(
          'This model cannot take video or audio references. Choose Seedance 2.0 or MiniMax H3.'
        );
      }
      if (support?.engine === 'minimax-h3') {
        /*
         * Official H3 rules: image ≤9, video ≤3, audio ≤3, roles are
         * reference_* (never first/last frame) and there is no combined
         * three-type cap. Audio-only is legal on H3; the Seedance rule below
         * does not apply. Any error here rejects before the kernel charges.
         */
        const { errors } = validateMinimaxVideoContent({
          referenceImages: references,
          referenceVideos: videoRefs,
          referenceAudios: audioRefs,
        });
        if (errors.length > 0)
          throw new Error(`MiniMax H3: ${errors.join('; ')}.`);
      } else if (
        audioRefs.length > 0 &&
        references.length === 0 &&
        videoRefs.length === 0
      ) {
        throw new Error(
          'Audio references need at least one reference image or video alongside.'
        );
      }
      if (
        support?.maxTotal &&
        references.length + videoRefs.length + audioRefs.length >
          support.maxTotal
      ) {
        throw new Error(
          `Up to ${support.maxTotal} reference files in total for this model.`
        );
      }
      const { duration, resolution } = cappedParams(
        input,
        model,
        anyRefs && Boolean(model.referenceVideo)
      );
      // Subject/style references use a separate capability and the executor’s structured parameter channel.
      const {
        imageUrl: _imageUrl,
        imageUrls,
        visualReferences: _visualReferences,
        videoReferences: _videoReferences,
        audioReferences: _audioReferences,
        brandKit: rawBrandKit,
        toolParams: rawToolParams,
        aspectRatio: rawAspectRatio,
        ...forwarded
      } = input;
      /*
       * 品牌套件:seedance 端点没有「品牌色 / 字体」参数,唯一的通道是提示词 ——
       * 把 resolved 里的色值、字体、logo 位置、规则原文写成一段英文附在用户
       * 提示词后;它带的图早已随 imageUrls 进了 references。整份 brandKit 落到
       * toolParams 留档(草稿 / Recreate 回灌要用),不作为一等键下发。
       */
      const brandKit = BrandKitSubmission.safeParse(rawBrandKit);
      const promptWithBrand = brandKit.success
        ? applyBrandKitToPrompt(
            typeof forwarded.prompt === 'string' ? forwarded.prompt : '',
            brandKit.data
          )
        : undefined;
      const toolParams =
        rawToolParams && typeof rawToolParams === 'object'
          ? { ...(rawToolParams as Record<string, unknown>) }
          : {};
      // Reference inputs come only from the validated form field, never stale hidden settings.
      delete toolParams.referenceImageUrls;
      delete toolParams.referenceVideoUrls;
      delete toolParams.referenceAudioUrls;
      if (references.length > 0) toolParams.referenceImageUrls = references;
      if (videoRefs.length > 0) toolParams.referenceVideoUrls = videoRefs;
      if (audioRefs.length > 0) toolParams.referenceAudioUrls = audioRefs;
      delete toolParams.brandKit;
      if (brandKit.success) toolParams.brandKit = brandKit.data;
      /*
       * 宽高比收口到模型枚举(2026-08-18):三个 t2v 端点的 aspect_ratio
       * 枚举各不相同(veo 2 档 / wan 5 档 / grok 7 档,OpenAPI 实证,登记在
       * video-decor)。枚举外的值**不下发**而不是夹到首项 —— 端点自己的
       * 默认(16:9)就是首项,少送一个键比替用户猜一档更诚实。
       * (先从 forwarded 里剥掉原始值,否则枚举外的串会随 spread 溜过去。)
       */
      const aspectRatio =
        typeof rawAspectRatio === 'string' &&
        model.t2vAspectRatios.includes(rawAspectRatio)
          ? rawAspectRatio
          : undefined;
      return {
        capability: anyRefs ? 'video.ref2v' : 'video.t2v',
        canonicalModelId: model.slug,
        input: {
          ...forwarded,
          ...(promptWithBrand !== undefined ? { prompt: promptWithBrand } : {}),
          ...(Object.keys(toolParams).length > 0 ? { toolParams } : {}),
          duration,
          resolution,
          ...(aspectRatio ? { aspectRatio } : {}),
          ...audioParam(input, model),
        },
      };
    },
    // 与 i2v 同源:unit='second' 按秒乘收口后的时长,'job' 按次全价;每秒积分按档取。
    // 带参考图时按参考图通道的值域收口(Veo 3.1 带图只收 8s),与 resolve 同一判据。
    estimateCredits: (input) =>
      estimateSeconds(
        input,
        model,
        Boolean(model.referenceVideo) &&
          referenceUrls(input).length +
            (Array.isArray(input.videoReferences)
              ? input.videoReferences.length
              : 0) +
            (Array.isArray(input.audioReferences)
              ? input.audioReferences.length
              : 0) >
            0
      ),
  };
}

/**
 * 音频生视频表单(0085 LTX 2.5 Audio-to-Video)。
 *
 * 与 t2v 表单**不共用提交体**:主输入是一段音频(`audioUrl` 必填),秒数就是
 * 音频的秒数(面板 probedSeconds 探出来送 `duration`,内核按它计费;没送则
 * fail-closed 30s),`imageUrls[0]` 是可选首帧;fal 端点 image_url 缺省时
 * prompt 必填,给了首帧 prompt 可空 —— 两条一起在 schema 里闸住,少一样是
 * 供应商 422 而钱已扣。没有 resolution / duration 档位(端点没有这两个字段),
 * aspect_ratio 收口到 decor 枚举(auto | 16:9 | 9:16)。
 */
function createVideoA2vForm(model: VideoModel): CreationFormDef {
  const seconds = model.audioSeconds ?? { min: 2, max: 20 };
  const inputSchema = z
    .looseObject({
      tool: z.literal('create-video'),
      prompt: z.string().default(''),
      audioUrl: z.string().min(1),
      imageUrls: z.array(z.string()).max(1).optional(),
      duration: z.number().int().min(1).max(60).optional(),
      aspectRatio: z.string().optional(),
    })
    .superRefine((input, ctx) => {
      const image = input.imageUrls?.[0];
      if (!image && !input.prompt.trim()) {
        ctx.addIssue({
          code: 'custom',
          path: ['prompt'],
          message: 'Add a prompt or a start frame for audio-to-video',
        });
      }
    });
  const cappedSeconds = (
    input: Record<string, unknown>
  ): number | undefined => {
    const raw =
      typeof input.duration === 'number' ? Math.round(input.duration) : NaN;
    if (!Number.isFinite(raw)) return undefined;
    return Math.min(Math.max(raw, seconds.min), seconds.max);
  };
  return {
    formId: `create-video:${model.slug}`,
    mediaInputs: {
      image: { field: 'imageUrls', array: true, max: 1 },
      audio: { field: 'audioUrl' },
    },
    tool: 'create-video',
    model: model.slug,
    inputSchema,
    resolve: (input) => {
      const duration = cappedSeconds(input);
      if (
        typeof input.duration === 'number' &&
        input.duration > seconds.max + 0.5
      ) {
        throw new Error(
          `This model takes audio up to ${seconds.max}s. Trim the audio or pick the other mode.`
        );
      }
      const {
        imageUrls,
        aspectRatio: rawAspectRatio,
        resolution: _resolution,
        toolParams: _toolParams,
        ...forwarded
      } = input;
      const aspectRatio =
        typeof rawAspectRatio === 'string' &&
        model.t2vAspectRatios.includes(rawAspectRatio)
          ? rawAspectRatio
          : undefined;
      const imageUrl = Array.isArray(imageUrls) ? imageUrls[0] : undefined;
      return {
        capability: 'video.a2v',
        canonicalModelId: model.slug,
        input: {
          ...forwarded,
          ...(typeof imageUrl === 'string' && imageUrl ? { imageUrl } : {}),
          ...(duration !== undefined ? { duration } : {}),
          ...(aspectRatio ? { aspectRatio } : {}),
        },
      };
    },
    // 按音频秒数计价;没探出秒数时按上限报(与内核 fail-closed 同向:面上 ≥ 实扣)。
    estimateCredits: (input) =>
      model.unit === 'second'
        ? creditsForVariant(model, composeVariant(undefined, undefined)) *
          (cappedSeconds(input) ?? seconds.max)
        : model.credits,
  };
}

/**
 * Mode 高档影子条(0054 wan-3.0 Prime)的表单化身:同一张 decor 的档位
 * (0054 实证六条端点入参同形,时长/分辨率/音轨收口逐项通用),只换 slug
 * 与价。工作台切到 Prime 后提交打的是 `create-video:wan-3.0-prime`,没这
 * 张表就是 400(0047 motion-sync 同款纪律)。
 */
function proShadowOf(model: VideoModel): VideoModel | null {
  if (!model.pro) return null;
  return {
    ...model,
    slug: model.pro.slug,
    name: model.pro.slug,
    credits: model.pro.credits,
    unit: model.pro.unit,
    /*
     * 分档价必须换成影子条自己的(LQW-219,与 tierShadowsOf 同口径)。漏了这一位,
     * `{...model}` 把主条的分档表摊给影子,估价按档命中的是**主条**那一档:
     * seedance-2.0-fast 720p 5s 卡上写 2300(Normal 460/s),内核按影子条收
     * 1860(372/s);wan-3.0-prime / ltx-2.5-pro 反过来,卡价低于实扣。影子条
     * 没有分档行时这里是空 / 缺省,估价回落影子条的 credits,同样不许继承主条。
     */
    creditsByVariant: model.pro.creditsByVariant,
    referenceVideo: model.pro.referenceVideo,
    // 值域只在两档不同时被覆盖(0064 seedance fast:480p|720p)。不覆盖的话
    // 影子表单继承主档四档,服务端 cappedParams 就夹不住 4k → fal 422。
    ...(model.pro.resolutions ? { resolutions: model.pro.resolutions } : {}),
    /*
     * duration 同理(0069 LTX 2.5:pro 端点只吃 6|8|10,fast 全档 6..20)。
     * decor.proDurations 随 {...decor} 摊在主条上,这里搬给影子 ——
     * cappedParams 夹的就是这份 durations,12s 提交 Pro 会被夹回 10。
     */
    ...(model.proDurations ? { durations: model.proDurations } : {}),
    // 音频形的 pro 端点音频上限更短(fal:pro 10s / fast 20s,0085)。
    ...(model.audioSeconds?.proMax
      ? {
          audioSeconds: {
            min: model.audioSeconds.min,
            max: model.audioSeconds.proMax,
          },
        }
      : {}),
    pro: undefined,
    tiers: undefined,
  };
}

/**
 * 多档 Mode 卡的影子档(LQW-74 Veo 3.1 的 Lite / Fast)的表单化身:与 proShadowOf
 * 同一思路 —— 同一张 decor 的档位与规则(4K 只能 8s 等随 {...model} 带过去),只换
 * slug、价、参考图通道与该档收窄的值域。工作台切到 Lite 后提交打的是
 * `create-video:veo-3.1-lite`,没这张表就是 400。Lite 没有参考图通道 →
 * imagesSchema 恒 max 0(服务端拒图)。
 */
function tierShadowsOf(model: VideoModel): VideoModel[] {
  return (model.tiers ?? []).map((tier) => ({
    ...model,
    slug: tier.slug,
    name: tier.slug,
    credits: tier.credits,
    unit: tier.unit,
    creditsByVariant: tier.creditsByVariant,
    referenceVideo: tier.referenceVideo,
    ...(tier.resolutions ? { resolutions: tier.resolutions } : {}),
    ...(tier.durations ? { durations: tier.durations } : {}),
    pro: undefined,
    tiers: undefined,
  }));
}

/**
 * 视频域全量表单:两份名录出两批(i2v 池 → animate-video,t2v 池 →
 * create-video),带 pro 影子条的模型每批多出一张影子表单。
 *
 * 2026-08-19(0046)起两池分叉:kling-o1-flf / wan-2.6 / kling-2.1 只有 i2v
 * 端点,i2v 名录里有它们、t2v 名录没有 —— 单名录出双批会给它们配上一张提交
 * 必失败的 t2v 表单。投影按能力分池(video-catalog 的 capability 参数),
 * 这里只做笛卡尔积。
 */
export function buildVideoCreationForms(
  i2vModels: readonly VideoModel[],
  t2vModels: readonly VideoModel[]
): CreationFormDef[] {
  const withShadow = (model: VideoModel): VideoModel[] => {
    const shadow = proShadowOf(model);
    return [model, ...(shadow ? [shadow] : []), ...tierShadowsOf(model)];
  };
  return [
    ...i2vModels.flatMap(withShadow).map((model) => animateVideoForm(model)),
    ...t2vModels
      .flatMap(withShadow)
      .map((model) =>
        model.audioInput ? createVideoA2vForm(model) : createVideoForm(model)
      ),
  ];
}

/* ------------------------------------------------------------------ *
 * 视频**工具面**(2026-08-17)——一面一条模型、不可切换、按次计价。
 *
 * 与上面两批的形状差别:那两批是「一个池 × 一个工具」的笛卡尔积,这批是
 * 「一个工具 ← 一条模型」的一一对应。共同点只剩「按次计价、价签与
 * model_price 同源」。
 *
 * 端点方言(哪个端点吃 `text_prompt`、哪个要 `relit_cond_type`)**不在这里**
 * ——它活在 extensions/ai/fal/videos.ts 的方言表里。这一层只负责:
 * 决定 capability、把必填闸在服务端兜住、把面级参数以中性语义名透传。
 * ------------------------------------------------------------------ */

/** 一个面需要的主输入。缺了就是 422/白扣费,所以服务端也要兜一道。 */
type VideoToolNeed = 'video' | 'image' | 'audio';

export const VIDEO_TOOL_SPECS: readonly {
  tool: string;
  capability: string;
  needs: readonly VideoToolNeed[];
  /** 端点把 prompt 标成 required 的面(实测,见迁移 0032 头注)。 */
  promptRequired?: boolean;
  /**
   * promptRequired 的例外:toolParams[param] === value 时 prompt 可空
   * 前端同一份事实在 data.ts 的 prompt.optionalWhen)。
   */
  promptOptionalWhen?: { param: string; value: string };
  /**
   * `max(ceil(d), 10)`)。resolve 把提交体 duration 抬到下限再交内核,估价同式,
   * 面上 / 估价 / 实扣三处同一个数。缺省 = 无下限。
   */
  minBillableSeconds?: number;
  /** toolParams 的服务端闸(未知值 = 校验失败,不受理不扣费)。缺省 = 透传不闸。 */
  toolParamsSchema?: z.ZodType;
  /** 这一面的 job deadline(毫秒);缺省走内核 10 分钟。 */
  deadlineMs?: number;
}[] = [
  // 先上 Kling O1),表单走下面的 buildEditVideoForms —— 与 motion-sync /
  // lip-sync / replace-character 同一条纪律。
  { tool: 'replace-background', capability: 'video.relight', needs: ['video'] },
  { tool: 'relight-video', capability: 'video.relight', needs: ['video'] },
  // motion-sync / lip-sync 不在这批(2026-08-19,0047/0048):两面自此是
  // buildLipSyncForms —— 留在这里会让单模型投影(projectVideoToolModel)
  // 在多条同能力模型里按行序随机取一条。
  // video-upscale 不在这批(2026-09-29,0104,LQW-45):自此是模型池面(BytePlus vCube
  // 主条 + Pro 影子条;Topaz 待 LQW-52),表单走下面的 buildUpscaleForms —— 留在这里
  // 会让单模型投影在两条同能力模型里按行序取一条,与 motion-sync / lip-sync 同一条纪律。
  // 3 条我们上 2 条),表单走下面的 buildReplaceCharacterForms —— 留在这里会让
  // 单模型投影在两条同能力模型里按行序取一条,与 motion-sync / lip-sync 同一条纪律。
  // extend-video 不在这批(2026-09-29,0102,LQW-61):自此是模型池面(FLUX 3 Video /
  // LTX 2.3 / Grok),表单走下面的 buildExtendVideoForms —— 留在这里会让单模型投影
  // 在三条同能力模型里按行序取一条(Director 的 Extend 另由 projectVideoToolModel 钉 grok)。
  { tool: 'add-sound-effect', capability: 'video.sfx', needs: ['video'] },
  /*
   * Dub Video(2026-09-29,迁移 0099,LQW-110):HeyGen v2 translate,一种语言一单。
   * targetLanguage 必须是共享语言表 22 个 code 之一(供应商没有的语种进来就是
   * 终态失败而钱已扣);lipSync 可选布尔。计费秒数 = max(源片秒数, 10),上限 180
   * (DUB 能力档,与内核同表)。HeyGen 翻译是分钟级,deadline 与 replace-character 同放 30 分钟。
   */
  {
    tool: 'dub-video',
    capability: 'video.dub',
    needs: ['video'],
    minBillableSeconds: 10,
    toolParamsSchema: z.looseObject({
      targetLanguage: z.enum(DUB_LANGUAGE_CODES as [string, ...string[]]),
      lipSync: z.boolean().optional(),
    }),
    deadlineMs: 30 * 60_000,
  },
  {
    tool: 'restyle-video',
    capability: 'video.restyle',
    needs: ['video'],
    promptRequired: true,
  },
];

/** 装配层要一次拿齐这些能力的模型。 */
export const VIDEO_TOOL_CAPABILITIES: readonly string[] = [
  ...new Set(VIDEO_TOOL_SPECS.map((spec) => spec.capability)),
];

const urlish = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0;

/**
 * 按秒计费的秒数上限,镜像内核 accept.ts 的 MAX_BILLABLE_SECONDS(_BY_CAPABILITY):
 * 缺省 30;lip-sync 300(0086,kling-avatar 收 300s 音频);dub 180(0099,源片
 * 最长 3 分钟);upscale 60(LQW-45,vCube 上传闸 60 s)。与内核、
 * video-form-panel.tsx 三处同表,估价与实扣才不会分叉。
 */
const MAX_BILLABLE_SECONDS_BY_CAPABILITY: Record<string, number> = {
  'video.lipsync': 300,
  'video.dub': 180,
  'video.upscale': 60,
};

function maxBillableSecondsOf(capability: string): number {
  return MAX_BILLABLE_SECONDS_BY_CAPABILITY[capability] ?? 30;
}

/**
 * 计费秒数下限(spec.minBillableSeconds):提交体里合法的 duration 抬到下限;
 * 缺失 / 非法原样留给内核 fail-closed 到上限。resolve 与 estimateCredits 同过这一道。
 */
function floorDuration(
  input: Record<string, unknown>,
  min: number | undefined
): Record<string, unknown> {
  if (!min || typeof input.duration !== 'number') return input;
  if (!Number.isFinite(input.duration) || input.duration >= min) return input;
  return { ...input, duration: min };
}

function videoToolInputSchema(spec: (typeof VIDEO_TOOL_SPECS)[number]) {
  return z
    .looseObject({
      tool: z.literal(spec.tool),
      prompt: z.string().default(''),
      /** 源视频 —— 11 个面无一例外都要。 */
      videoUrl: z.string().optional(),
      /** 主体图 / 替换角色(Motion Sync、Replace Character)。 */
      imageUrl: z.string().optional(),
      /** 配音轨(Lip-Sync)。 */
      audioUrl: z.string().optional(),
      /**
       * 秒。Extend / Add Sound Effect 用得上;方言翻译在适配器。lip-sync 自
       * 上限跟能力走(与内核 MAX_BILLABLE_SECONDS_BY_CAPABILITY 同表)。
       */
      duration: z
        .number()
        .int()
        .min(1)
        .max(maxBillableSecondsOf(spec.capability))
        .optional(),
      /**
       * 面级参数,键是中性语义名(`relightMode` / `maskPrompt` /
       * `upscaleFactor` / `keepAudio` …)。适配器的方言表按端点翻译。
       */
      toolParams: z.record(z.string(), z.unknown()).optional(),
    })
    .superRefine((input, ctx) => {
      /*
       * 服务端闸。UI 已经把 Generate 按同样的条件置灰,但直接打 API 的请求
       * 也必须兜住 —— 少一条 video_url 是供应商侧 422 终态失败,而那一单
       * 用户已经付过钱了(与 image-forms 的 cappedImageCount 同一条纪律)。
       */
      const missing: string[] = [];
      if (spec.needs.includes('video') && !urlish(input.videoUrl))
        missing.push('videoUrl');
      if (spec.needs.includes('image') && !urlish(input.imageUrl))
        missing.push('imageUrl');
      if (spec.needs.includes('audio') && !urlish(input.audioUrl))
        missing.push('audioUrl');
      const promptOptional =
        spec.promptOptionalWhen !== undefined &&
        input.toolParams?.[spec.promptOptionalWhen.param] ===
          spec.promptOptionalWhen.value;
      if (spec.promptRequired && !promptOptional && !urlish(input.prompt))
        missing.push('prompt');
      for (const field of missing) {
        ctx.addIssue({
          code: 'custom',
          path: [field],
          message: `${field} is required for ${spec.tool}`,
        });
      }
      if (spec.toolParamsSchema) {
        const params = spec.toolParamsSchema.safeParse(input.toolParams ?? {});
        if (!params.success) {
          for (const issue of params.error.issues) {
            ctx.addIssue({
              code: 'custom',
              path: ['toolParams', ...issue.path.map(String)],
              message: issue.message,
            });
          }
        }
      }
    });
}

function videoToolForm(
  spec: (typeof VIDEO_TOOL_SPECS)[number],
  model: VideoToolModel & { creditsByVariant?: Record<string, number> }
): CreationFormDef {
  return {
    formId: `${spec.tool}:${model.slug}`,
    tool: spec.tool,
    model: model.slug,
    inputSchema: videoToolInputSchema(spec),
    mediaInputs: Object.fromEntries(
      spec.needs.map((kind) => [kind, { field: `${kind}Url` }])
    ),
    resolve: (input) => ({
      capability: spec.capability,
      canonicalModelId: model.slug,
      /*
       * 原样透传:lane 的 parseVideoInput 认 camel 也认 snake,适配器按
       * providerModelId 决定落哪些键。这里**不**做键名翻译 —— 翻译在两处
       * 各来一遍,漂移只是时间问题。唯一的改写是计费秒数下限(floorDuration)。
       */
      input: floorDuration(input, spec.minBillableSeconds),
    }),
    /*
     * 镜像内核 billableSeconds(缺失回上限 30,资金面 fail-closed 同款),
     * 免得估价漂移。0071 起 motion 池真走 'second' 行:每秒单价 × 参考视频
     * `单价 × Math.ceil(duration)` 同式);面上 30s 硬上限与内核
     * MAX_BILLABLE_SECONDS 同值,clamp 不会少收。
     */
    estimateCredits: (rawInput) => {
      const input = floorDuration(rawInput, spec.minBillableSeconds);
      /*
       * 分档(0090 Edit Video 的 720p / 1080p):按提交体一等字段 resolution
       * 取档,与内核 billingVariant → pickVariantPrice 同一份规则;没给档 /
       * 不认识的档落到最贵那档(creditsForVariant 的 fail-closed)。
       * 帧率(LQW-45 vCube):toolParams.frameRate,与内核同一只 frameRateOf /
       */
      const rawResolution = input.resolution;
      const resolution =
        typeof rawResolution === 'string' && rawResolution.trim().length > 0
          ? rawResolution.trim()
          : null;
      const unitCredits = creditsForVariant(
        model,
        composeVariant(resolution, undefined, frameRateOf(input))
      );
      if (model.unit !== 'second') return unitCredits;
      const cap = maxBillableSecondsOf(spec.capability);
      const parsed = Math.round(Number(input.duration));
      const seconds =
        Number.isFinite(parsed) && parsed >= 1 ? Math.min(parsed, cap) : cap;
      return unitCredits * seconds;
    },
  };
}

/**
 * 按能力名录出这 11 张表单。查不到模型的面**不出表单** —— 那样提交端点
 * 直接 400「未注册」,而不是配一张提交必失败的表(与 video-catalog 里
 * 「装饰缺条不上架」同款纪律)。
 */
export function buildVideoToolForms(
  toolModels: ReadonlyMap<string, VideoToolModel>
): CreationFormDef[] {
  const out: CreationFormDef[] = [];
  for (const spec of VIDEO_TOOL_SPECS) {
    const model = toolModels.get(spec.capability);
    if (!model) continue;
    const form = videoToolForm(spec, model);
    out.push(spec.deadlineMs ? { ...form, deadlineMs: spec.deadlineMs } : form);
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * Motion Sync 模型池表单(2026-08-19,迁移 0047)
 *
 * byte-plus-dreamactor-m2),不再是「一面一条」。表单形状与其余工具面相同
 * (needs=video+image 的服务端闸、toolParams 透传),差别只在**逐模型出一张**
 * —— formId `motion-sync:{canonicalModelId}`,工作台按当前选中的模型拼键。
 *
 * kling 的 Video Mode(Standard|Pro)在数据侧是 std 主条 + pro 影子条两个
 * canonical(见 0047 头注),两条**都要有表单**:工作台切到 Pro 后提交打的
 * 是 `motion-sync:kling-v3-motion-pro`,没这张表就是 400。
 * ------------------------------------------------------------------ */

const MOTION_SYNC_SPEC: (typeof VIDEO_TOOL_SPECS)[number] = {
  tool: 'motion-sync',
  capability: 'video.motion',
  needs: ['video', 'image'],
};

/** 池里每条(含 pro 影子条)出一张表单。 */
export function buildMotionSyncForms(
  models: readonly {
    slug: string;
    credits: number;
    unit: string;
    pro?: { slug: string; credits: number; unit: string };
  }[]
): CreationFormDef[] {
  const out: CreationFormDef[] = [];
  for (const model of models) {
    out.push(
      videoToolForm(MOTION_SYNC_SPEC, {
        slug: model.slug,
        name: model.slug,
        credits: model.credits,
        unit: model.unit,
      })
    );
    if (model.pro) {
      out.push(
        videoToolForm(MOTION_SYNC_SPEC, {
          slug: model.pro.slug,
          name: model.pro.slug,
          credits: model.pro.credits,
          unit: model.pro.unit,
        })
      );
    }
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * Replace Character 模型池表单
 *
 * 与 motion 池同一形状:needs = video + image,逐模型一张表(formId
 * `replace-character:{canonicalModelId}`),按秒计价由 videoToolForm 的
 * estimateCredits 镜像内核。池里今天没有 pro 影子条。
 * ------------------------------------------------------------------ */

const REPLACE_CHARACTER_SPEC: (typeof VIDEO_TOOL_SPECS)[number] = {
  tool: 'replace-character',
  capability: 'video.actor',
  needs: ['video', 'image'],
};

/**
 * 这一面的 job deadline(毫秒)。内核缺省 10 分钟 —— 2026-09-10 生产实跑:
 * wan animate/replace 720p 一段 7.2 s 源片 fal 侧跑了 13.7 分钟,10 分钟一到
 * executor 把单子停成 RECONCILING(AWAIT_BUDGET_EXHAUSTED),靠 reconciler 下一轮
 * 才把成片收回来(job d37e68bf,822 s 后 SUCCEEDED);Kling O1 v2v edit 也是
 * 分钟级。放到 30 分钟,与 world 的 create-3d-world 同一机制(types.ts deadlineMs 注)。
 */
const REPLACE_CHARACTER_DEADLINE_MS = 30 * 60_000;

export function buildReplaceCharacterForms(
  models: readonly { slug: string; credits: number; unit: string }[]
): CreationFormDef[] {
  return models.map((model) => ({
    ...videoToolForm(REPLACE_CHARACTER_SPEC, {
      slug: model.slug,
      name: model.slug,
      credits: model.credits,
      unit: model.unit,
    }),
    deadlineMs: REPLACE_CHARACTER_DEADLINE_MS,
  }));
}

/* ------------------------------------------------------------------ *
 * Edit Video 模型池表单
 *
 * 与 replace-character 池同一形状:needs = video、prompt 必填(kling o1 edit
 * 端点 required = prompt + video_url),逐模型一张表(formId
 * `modify-video:{canonicalModelId}`)。按秒 + 分档估价由 videoToolForm 镜像内核
 * (提交体一等字段 duration / resolution)。Kling O1 v2v edit 是分钟级
 * (2026-09-10 生产实跑 325 s),deadline 与 replace-character 同放 30 分钟。
 * ------------------------------------------------------------------ */

const EDIT_VIDEO_SPEC: (typeof VIDEO_TOOL_SPECS)[number] = {
  tool: 'modify-video',
  capability: 'video.edit',
  needs: ['video'],
  promptRequired: true,
};

/**
 * 逐模型的「prompt 可空」例外:LTX 2.3 Retake 选 Audio only
 * `ltx-2.3/retake-video` 的 prompt 字段 `minLength:1`,空串会被拒收,适配器
 * 在发给供应商前把空提示词代填成中性默认句(LQW-158)。其余模型照旧必填。
 */
const EDIT_VIDEO_PROMPT_OPTIONAL_WHEN: Record<
  string,
  { param: string; value: string }
> = {
  'ltx-2.3-retake': { param: 'retakeMode', value: 'replace_audio' },
};

/**
 * LTX 2.3 Retake 的秒数规范化(LQW-145)。适配器(fal/videos.ts)下发时优先读
 * toolParams.retakeSeconds、夹 2–20;计费读一等字段 duration。两者曾可分叉:
 * duration:1 配 retakeSeconds:20 → 只收 1 秒、下发 20 秒。这里统一口径:
 *   precise = clamp(retakeSeconds ?? duration ?? 5, 2, 20),保留一位小数;
 *   duration = ceil(precise);toolParams.retakeSeconds = precise。
 * 前台 retakeSubmission 已是 duration = ceil(选段)、选段 2–20,对前台单幂等。
 */
const RETAKE_MIN_SECONDS = 2;
const RETAKE_MAX_SECONDS = 20;
const RETAKE_DEFAULT_SECONDS = 5;

const finiteNumber = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

export function normalizeRetakeInput(
  input: Record<string, unknown>
): Record<string, unknown> {
  const toolParams =
    typeof input.toolParams === 'object' &&
    input.toolParams !== null &&
    !Array.isArray(input.toolParams)
      ? (input.toolParams as Record<string, unknown>)
      : {};
  const raw =
    finiteNumber(toolParams.retakeSeconds) ??
    finiteNumber(input.duration) ??
    RETAKE_DEFAULT_SECONDS;
  const clamped = Math.min(
    Math.max(raw, RETAKE_MIN_SECONDS),
    RETAKE_MAX_SECONDS
  );
  const precise = Math.round(clamped * 10) / 10;
  return {
    ...input,
    duration: Math.ceil(precise),
    toolParams: { ...toolParams, retakeSeconds: precise },
  };
}

/** 逐模型的 input 规范化;resolve 与 estimateCredits 都先过这一道。 */
const EDIT_VIDEO_INPUT_NORMALIZERS: Record<
  string,
  (input: Record<string, unknown>) => Record<string, unknown>
> = {
  'ltx-2.3-retake': normalizeRetakeInput,
};

export function buildEditVideoForms(
  models: readonly {
    slug: string;
    credits: number;
    unit: string;
    creditsByVariant?: Record<string, number>;
  }[]
): CreationFormDef[] {
  return models.map((model) => {
    const form = videoToolForm(
      EDIT_VIDEO_PROMPT_OPTIONAL_WHEN[model.slug]
        ? {
            ...EDIT_VIDEO_SPEC,
            promptOptionalWhen: EDIT_VIDEO_PROMPT_OPTIONAL_WHEN[model.slug],
          }
        : EDIT_VIDEO_SPEC,
      {
        slug: model.slug,
        name: model.slug,
        credits: model.credits,
        unit: model.unit,
        creditsByVariant: model.creditsByVariant,
      }
    );
    const normalize = EDIT_VIDEO_INPUT_NORMALIZERS[model.slug];
    return {
      ...form,
      ...(normalize
        ? {
            resolve: (input, ctx) => form.resolve(normalize(input), ctx),
            estimateCredits: (input, ctx) =>
              form.estimateCredits(normalize(input), ctx),
          }
        : {}),
      deadlineMs: REPLACE_CHARACTER_DEADLINE_MS,
    } satisfies CreationFormDef;
  });
}

/* ------------------------------------------------------------------ *
 * Extend Video 模型池表单(2026-09-29,迁移 0102;LQW-61)
 *
 * 与 replace-character / modify-video 池同一形状:needs = video,逐模型一张表
 * (formId `extend-video:{canonicalModelId}`)。计费秒 = 提交体一等字段 duration
 * (扩展出的秒数),分档按一等字段 resolution —— 估价由 videoToolForm 镜像内核。
 *
 * 逐模型的服务端闸(档位取目录下发的装饰,与面上同一份事实):
 *  - prompt:FLUX 3 端点 required(面上必填,decor.promptRequired);LTX 2.3 可空;
 *    Grok 端点 required 但面上写 optional,由适配器兜中性续拍句(2026-08-18 口径不变)。
 *  - duration:模型登记了时长档(FLUX 5..20、LTX 2/4/6/8/10)就**必须**给且在档内 ——
 *    缺了内核按 30 s fail-closed 收,而 FLUX 端点缺省是 auto(秒数由模型定),面上写 A
 *    扣的是 B。Grok 没有时长档(一口价),沿用今天的 1..30 宽闸,Director 送 2–10。
 *  - resolution:登记了分辨率档(FLUX 720p / 1080p)就必须给且在档内;
 *  - aspectRatio:登记了画幅档(FLUX)时给了就必须在档内;
 *  - toolParams.extendMode(LTX 方向):'end' | 'start'。
 * ------------------------------------------------------------------ */

const EXTEND_VIDEO_SPEC: (typeof VIDEO_TOOL_SPECS)[number] = {
  tool: 'extend-video',
  capability: 'video.extend',
  needs: ['video'],
  toolParamsSchema: z.looseObject({
    extendMode: z.enum(['end', 'start']).optional(),
  }),
};

export function buildExtendVideoForms(
  models: readonly {
    slug: string;
    credits: number;
    unit: string;
    creditsByVariant?: Record<string, number>;
    durations: readonly number[];
    resolutions: readonly string[];
    t2vAspectRatios: readonly string[];
    promptRequired?: boolean;
  }[]
): CreationFormDef[] {
  return models.map((model) => {
    const form = videoToolForm(
      model.promptRequired
        ? { ...EXTEND_VIDEO_SPEC, promptRequired: true }
        : EXTEND_VIDEO_SPEC,
      {
        slug: model.slug,
        name: model.slug,
        credits: model.credits,
        unit: model.unit,
        creditsByVariant: model.creditsByVariant,
      }
    );
    const inputSchema = form.inputSchema.superRefine((raw, ctx) => {
      const input = (raw ?? {}) as Record<string, unknown>;
      if (model.durations.length > 0) {
        const duration = input.duration;
        if (
          typeof duration !== 'number' ||
          !model.durations.includes(duration)
        ) {
          ctx.addIssue({
            code: 'custom',
            path: ['duration'],
            message: `duration must be one of ${model.durations.join(', ')} for ${model.slug}`,
          });
        }
      }
      if (model.resolutions.length > 0) {
        const resolution = input.resolution;
        if (
          typeof resolution !== 'string' ||
          !model.resolutions.includes(resolution)
        ) {
          ctx.addIssue({
            code: 'custom',
            path: ['resolution'],
            message: `resolution must be one of ${model.resolutions.join(', ')} for ${model.slug}`,
          });
        }
      }
      if (
        model.t2vAspectRatios.length > 0 &&
        input.aspectRatio !== undefined &&
        (typeof input.aspectRatio !== 'string' ||
          !model.t2vAspectRatios.includes(input.aspectRatio))
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['aspectRatio'],
          message: `aspectRatio must be one of ${model.t2vAspectRatios.join(', ')} for ${model.slug}`,
        });
      }
    });
    return { ...form, inputSchema } satisfies CreationFormDef;
  });
}

/* ------------------------------------------------------------------ *
 * Upscale Video 模型池表单(2026-09-29,迁移 0104;LQW-45)
 *
 * 与 replace-character / modify-video 池同一形状:needs = video,逐模型一张表(formId
 * `video-upscale:{canonicalModelId}`),主条与 Pro 影子条各一张。计费秒 = 提交体一等
 * 字段 duration(源片秒数,上限 60),分档 = 一等字段 resolution × toolParams.frameRate
 * —— 估价由 videoToolForm 镜像内核(同一只 composeVariant)。
 *
 * 服务端闸(档位取 video-decor 的 VCUBE_UPSCALE_*,与面上浮层同一份事实):
 *  - resolution 必须给且是 1080p / 2k / 4k 之一(缺了内核按最贵档收,而适配器也按最贵档出);
 *  - toolParams.frameRate 必须给且是 30 / 60 之一(120 owner 未批);
 *  - toolParams.videoMode **不信客户端**:resolve 按 canonical 钉成 standard(主条)/
 *    pro(影子条)—— 适配器按它发 enhancement_tier,Pro 是 10 倍成本,客户端在主条上
 *    送 'pro' 就是拿 Standard 的价换 Pro 的货(lip-sync aurora 的同端点两档就没钉)。
 *  - 不收 upscaleFactor / outputQuality(FlashVSR 的键,0104 起撤下)。
 * 超分是分钟级,deadline 与 replace-character 同放 30 分钟。
 * ------------------------------------------------------------------ */

const UPSCALE_SPEC: (typeof VIDEO_TOOL_SPECS)[number] = {
  tool: 'video-upscale',
  capability: 'video.upscale',
  needs: ['video'],
  toolParamsSchema: z.looseObject({
    frameRate: z
      .number()
      .refine((value) => VCUBE_UPSCALE_FRAME_RATES.includes(value), {
        message: `frameRate must be one of ${VCUBE_UPSCALE_FRAME_RATES.join(', ')}`,
      }),
    videoMode: z.enum(['standard', 'pro']).optional(),
    upscaleFactor: z.undefined(),
    outputQuality: z.undefined(),
  }),
};

/** vCube 面上露的分辨率档值(fal target_resolution 字面值)。 */
const VCUBE_RESOLUTION_VALUES: readonly string[] = VCUBE_UPSCALE_RESOLUTIONS.map(
  (item) => item.value
);

export function buildUpscaleForms(
  models: readonly {
    slug: string;
    credits: number;
    unit: string;
    creditsByVariant?: Record<string, number>;
    pro?: {
      slug: string;
      credits: number;
      unit: string;
      creditsByVariant?: Record<string, number>;
    };
  }[]
): CreationFormDef[] {
  const formFor = (
    model: {
      slug: string;
      credits: number;
      unit: string;
      creditsByVariant?: Record<string, number>;
    },
    videoMode: 'standard' | 'pro'
  ): CreationFormDef => {
    const form = videoToolForm(UPSCALE_SPEC, {
      slug: model.slug,
      name: model.slug,
      credits: model.credits,
      unit: model.unit,
      creditsByVariant: model.creditsByVariant,
    });
    const inputSchema = form.inputSchema.superRefine((raw, ctx) => {
      const resolution = (raw as Record<string, unknown> | undefined)
        ?.resolution;
      if (
        typeof resolution !== 'string' ||
        !VCUBE_RESOLUTION_VALUES.includes(resolution)
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['resolution'],
          message: `resolution must be one of ${VCUBE_RESOLUTION_VALUES.join(', ')} for ${model.slug}`,
        });
      }
    });
    /** toolParams.videoMode 按 canonical 钉死(不信客户端)。 */
    const pinned = (input: Record<string, unknown>): Record<string, unknown> => {
      const params =
        typeof input.toolParams === 'object' &&
        input.toolParams !== null &&
        !Array.isArray(input.toolParams)
          ? (input.toolParams as Record<string, unknown>)
          : {};
      return { ...input, toolParams: { ...params, videoMode } };
    };
    return {
      ...form,
      inputSchema,
      resolve: (input, ctx) => form.resolve(pinned(input), ctx),
      estimateCredits: (input, ctx) => form.estimateCredits(pinned(input), ctx),
      deadlineMs: REPLACE_CHARACTER_DEADLINE_MS,
    } satisfies CreationFormDef;
  };
  const out: CreationFormDef[] = [];
  for (const model of models) {
    out.push(formFor(model, 'standard'));
    if (model.pro) out.push(formFor(model.pro, 'pro'));
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * Lip-Sync 模型池表单(2026-08-19,迁移 0048)
 *
 * 与 motion 池同一形状,多一层差别:**主输入逐模型分叉** —— aurora /
 * kling-avatar / omnihuman 吃 image+audio,白牌(sync-lipsync-v3)与
 * kling-lipsync-v1 吃 video+audio。needs 闸按模型给:给 image 组配一张
 * 要 video 的表,用户传了图就是 422 而钱已扣(反之亦然)。
 * 表里没有的模型回落 video+audio(0032 旧口径 —— 宁可闸严不闸松)。
 * ------------------------------------------------------------------ */

export const LIPSYNC_NEEDS_BY_MODEL: Record<string, readonly VideoToolNeed[]> =
  {
    'creatify-aurora': ['image', 'audio'],
    'creatify-aurora-pro': ['image', 'audio'],
    'kling-avatar': ['image', 'audio'],
    // Mode 卡 Pro 档的影子条(0071)—— 与主条同形,漏了这行就会回落
    // video+audio 的严闸,Pro 提交带图必 422。
    'kling-avatar-pro': ['image', 'audio'],
    'omnihuman-1.5': ['image', 'audio'],
    'sync-lipsync-v3': ['video', 'audio'],
    'kling-lipsync-v1': ['video', 'audio'],
  };

/** 池里每条(含 aurora 的 pro 影子条)出一张表单,needs 按模型。 */
export function buildLipSyncForms(
  models: readonly {
    slug: string;
    credits: number;
    unit: string;
    pro?: { slug: string; credits: number; unit: string };
  }[]
): CreationFormDef[] {
  const specFor = (slug: string): (typeof VIDEO_TOOL_SPECS)[number] => ({
    tool: 'lip-sync',
    capability: 'video.lipsync',
    needs: LIPSYNC_NEEDS_BY_MODEL[slug] ?? ['video', 'audio'],
  });
  const out: CreationFormDef[] = [];
  for (const model of models) {
    out.push(
      videoToolForm(specFor(model.slug), {
        slug: model.slug,
        name: model.slug,
        credits: model.credits,
        unit: model.unit,
      })
    );
    if (model.pro) {
      out.push(
        videoToolForm(specFor(model.pro.slug), {
          slug: model.pro.slug,
          name: model.pro.slug,
          credits: model.pro.credits,
          unit: model.pro.unit,
        })
      );
    }
  }
  return out;
}
