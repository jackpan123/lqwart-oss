/**
 * fal image adapter — satisfies the SAME ImageProviderAdapter contract as
 * openRouterImages, so the workflow's sync image lane needs zero changes:
 * submit -> in-step poll -> fetch result -> download CDN URLs -> bytes.
 * fal reports no in-band cost (costUsd null); margin tracking rides the
 * registry's unit_cost_usd_est until invoice true-up.
 */
import {
  ProviderError,
  type ImageDispatchRequest,
  type ImageDispatchResult,
  type ImageProviderAdapter,
} from '@/platform/kernel/provider';
import { z } from 'zod';

import { customImageSize } from '@/extensions/ai/image-size';

import { falAwaitCompletion, falResult, falSubmit } from './queue';

const imageResultSchema = z.object({
  images: z
    .array(
      z.object({
        url: z.string().url(),
        content_type: z.string().optional(),
      })
    )
    .min(1)
    .optional(),
  image: z
    .object({ url: z.string().url(), content_type: z.string().optional() })
    .optional(),
  /*
   * 供应商安全检查器的逐张标志(LQW-260)。fal-ai/z-image/turbo(含
   * /image-to-image)、flux-2/klein/9b、qwen-image 等端点的 Output 把它列为
   * 必有字段:「Whether the generated images contain NSFW concepts.」;
   * Input 的 enable_safety_checker 注明「images flagged as unsafe are
   * returned as black images」—— 被标记的那张是 HTTP 200 + 一张纯黑图,
   * 不走 falThrowHttpError 的错误体关键字识别。2026-09-30 生产单 c7e74e6e
   * 重取的结果原文:"has_nsfw_concepts":[true],原图 RGB 均值 0.009。
   * 宽松解析(元素 unknown、可 null/缺省):没有这个字段的端点(seedream v5
   * pro、qwen-image-max 的 Output 未声明)解析照旧;只认严格的 true。
   */
  has_nsfw_concepts: z.array(z.unknown()).nullish(),
});

const EXT_BY_CONTENT_TYPE: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  // recraft v4 text-to-vector 两条端点交付 SVG(content_type image/svg+xml,
  // 文件名 image.svg)。缺这一行会落到兜底 'png',存成 gen/…/o0.png,下载
  // 路由按存储键取扩展名,用户拿到一个装着 SVG 的 .png(LQW-56)。
  'image/svg+xml': 'svg',
};

/**
 * 输出参数的 fal 方言翻译,按端点家族分支(2026-08-12 逐端点 OpenAPI 实证,
 * scratchpad fal-*.json):
 *
 * - nano-banana 家族:`aspect_ratio` 直传(我们的 10 档全在其枚举内)+
 *   `output_format`;nano-banana-2/pro 另收 `resolution`('1K'|'2K'|'4K'),
 *   lite 的 schema **没有** resolution 字段,不送。
 * - openai/gpt-image:`image_size` 只收 6 个 preset(square_hd/portrait_4_3/
 *   portrait_16_9/landscape_4_3/landscape_16_9/…),比例按最近档映射;另收
 *   `quality`(auto/low/medium/high)与 `output_format`。preset 表达不了
 *   resolutionTier,该字段对 gpt 不落地(UI 侧也不给它出分辨率档)。
 * - seedream:`image_size` preset 同上,且 2k 档有专属 `auto_2K`(自动比例
 *   2K)——tier=2k 时优先表达分辨率。
 * - qwen-image-edit:`image_size` preset + `output_format`。
 * - grok-imagine(含 /edit):`aspect_ratio` 13 档枚举(取与 UI 档交集)、
 *   `resolution` 小写 '1k'|'2k'、`output_format`。
 *   (不给不认识参数的端点送未知字段,会 422)。
 */
const NANO_ASPECTS = new Set([
  '21:9',
  '16:9',
  '3:2',
  '4:3',
  '5:4',
  '1:1',
  '4:5',
  '3:4',
  '2:3',
  '9:16',
]);

/** grok-imagine 端点 aspect_ratio 枚举与我们 UI 档位的交集(OpenAPI 实证)。 */
/*
 * grok-imagine(含 /edit)端点 aspect_ratio 全枚举(2026-08-23 OpenAPI 复核
 * 与其倒数)进不来 —— 白名单外的值不下发,选了等于没选。
 */
const GROK_ASPECTS = new Set([
  '2:1',
  '20:9',
  '19.5:9',
  '16:9',
  '4:3',
  '3:2',
  '1:1',
  '2:3',
  '3:4',
  '9:16',
  '9:19.5',
  '9:20',
  '1:2',
]);

/** kling-image omni/o1 端点 aspect_ratio 枚举与 UI 档交集(OpenAPI 实证 9 档含 auto)。 */
const KLING_ASPECTS = new Set([
  '16:9',
  '9:16',
  '1:1',
  '4:3',
  '3:4',
  '3:2',
  '2:3',
  '21:9',
]);

/** flux-pro/kontext 系端点 aspect_ratio 枚举(OpenAPI 实证 9 档,含 9:21)。 */
const KONTEXT_ASPECTS = new Set([
  '21:9',
  '16:9',
  '4:3',
  '3:2',
  '1:1',
  '2:3',
  '3:4',
  '9:16',
  '9:21',
]);

/** reve 端点 aspect_ratio 枚举(OpenAPI 实证 7 档)。 */
const REVE_ASPECTS = new Set([
  '16:9',
  '9:16',
  '3:2',
  '2:3',
  '4:3',
  '3:4',
  '1:1',
]);

/**
 * OpenAPI 输入 schema 里没有 num_images 字段的端点(2026-08-13 实证):
 * 一次一张,送了未知字段有 422 风险。UI 侧同款事实由装饰表 countMax=1 钳制,
 * 这里是提交体的最后一道闸。
 */
const NO_NUM_IMAGES_ENDPOINTS = new Set([
  'fal-ai/flux-2-pro',
  'fal-ai/flux-2-max',
  'fal-ai/flux-2-flex',
  // /edit 形同样无 num_images 字段(0021 参考图路由,OpenAPI 实证)。
  'fal-ai/flux-2-pro/edit',
  'fal-ai/flux-2-max/edit',
  'fal-ai/flux-2-flex/edit',
  // fal OpenAPI 2026-09-24 实证:recraft v4 四条端点入参只有 prompt / image_size /
  // colors / background_color / enable_safety_checker,没有 num_images(LQW-134)。
  'fal-ai/recraft/v4/text-to-image',
  // LQW-56 影子档:pro 位图 / 矢量 / pro 矢量三条端点入参与上一条完全相同。
  'fal-ai/recraft/v4/pro/text-to-image',
  'fal-ai/recraft/v4/text-to-vector',
  'fal-ai/recraft/v4/pro/text-to-vector',
]);

const SEEDREAM_5_PRO_IDS = new Set([
  'bytedance/seedream/v5/pro/text-to-image',
  'bytedance/seedream/v5/pro/edit',
]);

const GPT_15_IDS = new Set([
  'fal-ai/gpt-image-1.5',
  'fal-ai/gpt-image-1.5/edit',
]);

/*
 * qwen 家族里**没有** `enable_prompt_expansion` 字段的端点(2026-08-23 OpenAPI
 * 实证):基础 fal-ai/qwen-image 只收 negative_prompt。给它送扩写开关会 422。
 */
const QWEN_NO_PROMPT_EXPANSION = new Set(['fal-ai/qwen-image']);

const QWEN_MAX_IDS = new Set([
  'fal-ai/qwen-image-max/text-to-image',
  'fal-ai/qwen-image-max/edit',
]);

const KLEIN_9B_IDS = new Set([
  'fal-ai/flux-2/klein/9b',
  'fal-ai/flux-2/klein/9b/base/edit',
]);

const IMAGE_URL_CAPS: Record<string, number> = {
  'bytedance/seedream/v5/pro/edit': 10,
  'fal-ai/gpt-image-1.5/edit': 16,
  'fal-ai/qwen-image-max/edit': 3,
  'fal-ai/flux-2/klein/9b/base/edit': 4,
};

/**
 * i2i 收**单数 image_url** 的端点(OpenAPI 实证)——通用层组装的 image_urls
 * 数组在这里降为首图单值。多图家族(nano/seedream/wan/kling/qwen/reve-remix)
 * 不在此列,保持数组直传。
 */
const SINGLE_IMAGE_URL_ENDPOINTS = new Set([
  'fal-ai/flux-pro/kontext',
  'fal-ai/flux-pro/kontext/max',
  'fal-ai/flux/dev/image-to-image',
  'fal-ai/juggernaut-flux/pro/image-to-image',
  'fal-ai/fast-sdxl/image-to-image',
  // z-image 的 i2i 形(2026-08-14 OpenAPI 实证):单数 image_url(必填)+
  // strength(默认 0.6,不送走端点默认);image_size/输出方言与 t2i 同分支。
  'fal-ai/z-image/turbo/image-to-image',
  // 超分两端点(2026-08-16 OpenAPI 实证):image_url 必填、单数。
  'fal-ai/topaz/upscale/image',
  'fal-ai/clarity-upscaler',
]);

/**
 * Topaz 面「Choose an upscale mode」→ 端点 `creativity`(整数 1..6)。
 * LQW-58 起只剩 Precise 档(及未知档)按这张表写死 —— 那一档的请求体
 * 杆(`upscale.creativity`)给值,且只在 Redefine preset 下送。
 */
const TOPAZ_MODE_CREATIVITY: Record<string, number> = {
  precise: 1,
  generative: 3,
  creative: 6,
};

/**
 * 0.35/0.6 即中档)。Precise 压创造力抬保真,Creative 反之。
 */
const CLARITY_MODE_TUNING: Record<
  string,
  { creativity: number; resemblance: number }
> = {
  precise: { creativity: 0.1, resemblance: 0.85 },
  refined: { creativity: 0.35, resemblance: 0.6 },
  creative: { creativity: 0.7, resemblance: 0.35 },
};

/** clarity 的 prompt 有端点默认值;送空串会把它覆盖成「无提示」。 */
const CLARITY_DEFAULT_PROMPT = 'masterpiece, best quality, highres';

const UPSCALE_FACTOR_CAP = 4;

function clampFactor(factor: number): number {
  return Math.min(UPSCALE_FACTOR_CAP, Math.max(1, factor));
}

function presetImageSize(aspectRatio: string | undefined): string | undefined {
  switch (aspectRatio) {
    case '1:1':
      return 'square_hd';
    case '9:16':
    case '9:21':
      return 'portrait_16_9';
    case '2:3':
    case '3:4':
    case '4:5':
      return 'portrait_4_3';
    case '16:9':
    case '21:9':
      return 'landscape_16_9';
    case '3:2':
    case '4:3':
    case '5:4':
      return 'landscape_4_3';
    default:
      return undefined;
  }
}

function gpt15Size(aspectRatio: string | undefined): string {
  if (
    aspectRatio === '16:9' ||
    aspectRatio === '4:3' ||
    aspectRatio === '3:2'
  ) {
    return '1536x1024';
  }
  if (
    aspectRatio === '9:16' ||
    aspectRatio === '3:4' ||
    aspectRatio === '2:3'
  ) {
    return '1024x1536';
  }
  return '1024x1024';
}

export function falImageParams(
  request: ImageDispatchRequest
): Record<string, unknown> {
  const id = request.providerModelId;
  const out: Record<string, unknown> = {};

  /*
   * 超分两端点(2026-08-16 fal OpenAPI 实证,见迁移 0030 头注)。它们的入参
   * 与生图家族没有交集 —— aspect_ratio/resolution/image_size 一个都不收,
   * 所以放在最前精确命中并早退,别让下面的家族规则给它们塞未知字段。
   */
  if (id === 'fal-ai/topaz/upscale/image') {
    const up = request.upscale;
    if (up?.factor !== undefined) out.upscale_factor = clampFactor(up.factor);
    if (up?.preset) out.model = up.preset;
    if (up?.sharpen !== undefined) out.sharpen = up.sharpen;
    if (up?.denoise !== undefined) out.denoise = up.denoise;
    if (up?.fixCompression !== undefined) {
      out.fix_compression = up.fixCompression;
    }
    if (up?.strength !== undefined) out.strength = up.strength;
    if (up?.subjectDetection) out.subject_detection = up.subjectDetection;
    if (up?.faceEnhancement !== undefined) {
      out.face_enhancement = up.faceEnhancement;
    }
    const generativeMode = up?.mode === 'generative' || up?.mode === 'creative';
    if (!generativeMode) {
      const creativity = up?.mode ? TOPAZ_MODE_CREATIVITY[up.mode] : undefined;
      if (creativity !== undefined) out.creativity = creativity;
    } else {
      /*
       * Generative / Creative(LQW-58):用户的 Advanced 值替代按档写死的
       * creativity。fal OpenAPI 写明 creativity / texture / autoprompt 只作用
       * 于 Redefine,别的 preset 不送。
       */
      if (up?.preset === 'Redefine') {
        if (up.creativity !== undefined) out.creativity = up.creativity;
        if (up.texture !== undefined) out.texture = up.texture;
        if (up.autoPrompt !== undefined) {
          out.autoprompt = up.autoPrompt;
          if (up.autoPrompt) out.prompt = null;
        }
      }
    }
    /*
     * Face 两杆:三档、所有 preset 都送(端点缺省 0.8 / 0,与 UI 缺省 0.5 / 0.5
     * 不同,必须显式送)。只在 face_enhancement 为真时随体(Precise 为 LQW-139)。
     */
    if (up?.faceEnhancement === true) {
      if (up.faceEnhancementStrength !== undefined) {
        out.face_enhancement_strength = up.faceEnhancementStrength;
      }
      if (up.faceEnhancementCreativity !== undefined) {
        out.face_enhancement_creativity = up.faceEnhancementCreativity;
      }
    }
    // 端点只收 jpeg/png(无 webp)。
    if (request.outputFormat === 'png' || request.outputFormat === 'jpeg') {
      out.output_format = request.outputFormat;
    }
    return out;
  }

  if (id === 'fal-ai/clarity-upscaler') {
    const up = request.upscale;
    if (up?.factor !== undefined) out.upscale_factor = clampFactor(up.factor);
    const tuning = up?.mode ? CLARITY_MODE_TUNING[up.mode] : undefined;
    if (tuning) {
      // Refined/Creative 档的「Choose an enhancement level」滑杆(LQW-58)
      // 直接给 creativity;没给(Precise 档 / 老客户端)回落按档的值。
      out.creativity =
        up?.mode !== 'precise' && up?.enhancementLevel !== undefined
          ? up.enhancementLevel
          : tuning.creativity;
      out.resemblance = tuning.resemblance;
    }
    // Version 段:Fast/Ultra 落在端点的采样步数上(值域 4..50)。
    if (up?.version === 'fast') out.num_inference_steps = 8;
    if (up?.version === 'ultra') out.num_inference_steps = 30;
    // 只有 Creative 档有(可选)提示词框;空着时通用层会送空串把端点默认
    // 覆盖掉 —— 补回来。用户写了就原样送。
    if (!request.prompt?.trim()) out.prompt = CLARITY_DEFAULT_PROMPT;
    return out;
  }

  // Nano Banana 初代(fal-ai/nano-banana[/edit]):aspect_ratio 同 10 档,但
  // schema **没有** resolution 字段 —— 必须先于 nano 通用分支精确命中,
  // 否则会被送 resolution。
  if (id === 'fal-ai/nano-banana' || id === 'fal-ai/nano-banana/edit') {
    if (request.aspectRatio && NANO_ASPECTS.has(request.aspectRatio)) {
      out.aspect_ratio = request.aspectRatio;
    }
    if (request.outputFormat) out.output_format = request.outputFormat;
    return out;
  }

  if (id.includes('nano-banana')) {
    if (request.aspectRatio && NANO_ASPECTS.has(request.aspectRatio)) {
      out.aspect_ratio = request.aspectRatio;
    }
    if (request.outputFormat) out.output_format = request.outputFormat;
    // 端点 resolution 枚举 1K|2K|4K:'3k'(executor 白名单为 seedream 5.0-lite
    // 放行)直传会 422,枚举外不送。
    if (
      (request.resolutionTier === '1k' ||
        request.resolutionTier === '2k' ||
        request.resolutionTier === '4k') &&
      !id.includes('nano-banana-2-lite')
    ) {
      out.resolution = request.resolutionTier.toUpperCase();
    }
    return out;
  }

  if (SEEDREAM_5_PRO_IDS.has(id)) {
    const size =
      customImageSize(request.aspectRatio, request.resolutionTier, {
        maxSide: 4096,
        minSide: 256,
        maxArea: 2048 * 2048,
        multiple: 16,
      }) ?? presetImageSize(request.aspectRatio);
    if (size) out.image_size = size;
    if (request.outputFormat === 'jpeg' || request.outputFormat === 'png') {
      out.output_format = request.outputFormat;
    }
    out.enable_safety_checker = true;
    return out;
  }

  if (GPT_15_IDS.has(id)) {
    out.image_size =
      id.endsWith('/edit') && !request.aspectRatio
        ? 'auto'
        : gpt15Size(request.aspectRatio);
    if (request.quality && request.quality !== 'auto') {
      out.quality = request.quality;
    }
    if (request.outputFormat) out.output_format = request.outputFormat;
    return out;
  }

  if (QWEN_MAX_IDS.has(id)) {
    const size = presetImageSize(request.aspectRatio);
    if (size) out.image_size = size;
    if (request.outputFormat) out.output_format = request.outputFormat;
    out.enable_safety_checker = true;
    return out;
  }

  if (KLEIN_9B_IDS.has(id)) {
    const size =
      customImageSize(request.aspectRatio, request.resolutionTier, {
        maxSide: 4096,
        minSide: 256,
        maxArea: 2048 * 2048,
        multiple: 16,
      }) ?? presetImageSize(request.aspectRatio);
    if (size) out.image_size = size;
    if (request.outputFormat) out.output_format = request.outputFormat;
    out.enable_safety_checker = true;
    return out;
  }

  if (id.includes('gpt-image')) {
    const size = presetImageSize(request.aspectRatio);
    if (size) out.image_size = size;
    if (request.quality) out.quality = request.quality;
    if (request.outputFormat) out.output_format = request.outputFormat;
    return out;
  }

  if (id.includes('seedream')) {
    // image_size 收 {width,height}(OpenAPI 实证,总像素 960²..4096²):
    // 比例 × 分辨率精确计算,替代此前的 auto_2K/auto_4K——auto_XK 由端点
    // 自动定比例,用户选的比例档会被丢弃。tier 缺省(异常入参)回落 preset。
    const size =
      customImageSize(request.aspectRatio, request.resolutionTier, {
        maxSide: 4096,
        minSide: 256,
        maxArea: 4096 * 4096,
        multiple: 16,
      }) ?? presetImageSize(request.aspectRatio);
    if (size) out.image_size = size;
    return out;
  }

  if (id === 'fal-ai/qwen-image') {
    // 开源权重版 Qwen Image(qwen-image-plus 商用档的名录替代位,owner
    // 2026-08-13 拍板)。OpenAPI 实证:image_size 收 preset **或任意
    // {width,height}**(单边 ≤14142)——按 比例 × 分辨率档 精确落地
    // (1K/2K 两档,面积预算与 klein 同款);output_format 枚举**仅
    // jpeg/png**,webp 会 422,不能落进下方 qwen 通用分支的三格式透传;
    // num_images 1..4 由通用层送(不入 NO_NUM_IMAGES)。
    /*
     * 真实约束是**单边 ≤1536**,不是面积,也不是 schema 上写的单边 ≤14142。
     * 端点不报错、不拒收,而是把超限的那一边直接截到 1536 —— 于是比例被
     * 悄悄改掉,照常扣费照常出图,UI 上看不出任何异常。
     *   送 880×1168   → 返回 880×1168   两边都不超,原样采纳;
     *   送 1760×2352  → 返回 1536×1536  两边都超,双双截断 ⇒ 正方形;
     *   送 1328×1760  → 返回 1328×1536  宽合法保留、高被截 ⇒ 比例仍歪。
     * 第三单正是这里先按 maxArea 收口的版本,它只让宽度合法、没管高度 ——
     * 用 maxSide 才是对的杠杆:customImageSize 会按比例整体缩放,两边同时
     * 落进包络。收口后 2k 档八档比例里七档偏差为 0(3:4 → 1152×1536),
     * 1k 档一个像素不变(3:4 仍是 880×1168,那一档本来就正确)。
     */
    const size =
      customImageSize(request.aspectRatio, request.resolutionTier, {
        maxSide: 1536,
        minSide: 256,
        maxArea: 1536 * 1536,
        multiple: 16,
      }) ?? presetImageSize(request.aspectRatio);
    if (size) out.image_size = size;
    if (request.outputFormat === 'png' || request.outputFormat === 'jpeg') {
      out.output_format = request.outputFormat;
    }
    return out;
  }

  if (id.includes('qwen-image')) {
    // 覆盖 qwen-image-edit-2511(#113 实证)与 0020 的 qwen-image-2/3 四端点
    // (2026-08-13 OpenAPI 复证:image_size 同 6 preset 枚举 + output_format
    // png/jpeg/webp)——同方言,共用本分支。
    const size = presetImageSize(request.aspectRatio);
    if (size) out.image_size = size;
    if (request.outputFormat) out.output_format = request.outputFormat;
    // negative_prompt 字段 OpenAPI 实证在册(2/3/max/基础款四端点均有)。
    if (request.negativePrompt) out.negative_prompt = request.negativePrompt;
    // Prompt Extend 开关 —— 基础 fal-ai/qwen-image 没有这个字段,别送。
    if (
      request.promptExtend !== undefined &&
      !QWEN_NO_PROMPT_EXPANSION.has(id)
    ) {
      out.enable_prompt_expansion = request.promptExtend;
    }
    return out;
  }

  if (id.includes('grok-imagine')) {
    // OpenAPI 实证(2026-08-12,scratchpad i2i-xai_grok-imagine*.json):
    // aspect_ratio 13 档枚举(与我们 UI 档的交集见 GROK_ASPECTS)、
    // resolution 小写 '1k'|'2k'(无 4k)、output_format;/edit 形多收
    // image_urls(通用层已送)。枚举外一律不送,fal 用端点默认。
    if (request.aspectRatio && GROK_ASPECTS.has(request.aspectRatio)) {
      out.aspect_ratio = request.aspectRatio;
    }
    if (
      request.resolutionTier === '1k' ||
      request.resolutionTier === '2k'
    ) {
      out.resolution = request.resolutionTier;
    }
    if (request.outputFormat) out.output_format = request.outputFormat;
    /*
     * quality 只有 v2.0 两端点收(t2i/edit 的 enum 均为 low|medium、默认
     * medium,2026-09-01 双端点 OpenAPI 实证);1.0 的 GrokImagineInput 没有
     * 这个键 —— 按端点段门控,别把键送给不认识它的老端点。
     */
    if (
      id.includes('/v2.0/') &&
      (request.quality === 'low' || request.quality === 'medium')
    ) {
      out.quality = request.quality;
    }
    return out;
  }

  // —— 以下分支为 0020 模型池新增端点,全部 2026-08-13 逐端点 OpenAPI 实证 ——

  if (id.includes('kling-image')) {
    // omni/o1 同形:aspect_ratio 9 档(含 auto)、resolution '1K'|'2K' 大写、
    // output_format png/jpeg/webp;i2i 同端点收 image_urls(通用层已送)。
    if (request.aspectRatio && KLING_ASPECTS.has(request.aspectRatio)) {
      out.aspect_ratio = request.aspectRatio;
    }
    if (request.resolutionTier === '1k' || request.resolutionTier === '2k') {
      out.resolution = request.resolutionTier.toUpperCase();
    }
    if (request.outputFormat) out.output_format = request.outputFormat;
    return out;
  }

  if (id.includes('flux-pro/kontext')) {
    // kontext 系(pro/max,t2i 与单图 i2i 同枚举):aspect_ratio 9 档、
    // output_format 仅 jpeg/png(webp 不在枚举,不送)。
    if (request.aspectRatio && KONTEXT_ASPECTS.has(request.aspectRatio)) {
      out.aspect_ratio = request.aspectRatio;
    }
    if (request.outputFormat === 'png' || request.outputFormat === 'jpeg') {
      out.output_format = request.outputFormat;
    }
    return out;
  }

  if (id.includes('/reve/')) {
    // text-to-image 与 remix 同收 aspect_ratio 7 档 + output_format 三种;
    // /edit(单图,无 aspect_ratio)不在路由表内。
    if (request.aspectRatio && REVE_ASPECTS.has(request.aspectRatio)) {
      out.aspect_ratio = request.aspectRatio;
    }
    if (request.outputFormat) out.output_format = request.outputFormat;
    return out;
  }

  if (id.includes('z-image')) {
    /*
     * preset 表达不了面积,改走 customImageSize —— TIER_AREA 里 MP 档的值
     * 就是字面总像素。比例选 Auto 时 customImageSize 拿不到有效比例,
     * 回落 presetImageSize('Auto') 也是 undefined,该字段整个不下发 = 端点默认。
     */
    const size =
      customImageSize(request.aspectRatio, request.resolutionTier, {
        maxSide: 2048,
        minSide: 256,
        maxArea: 4_000_000,
        multiple: 16,
      }) ?? presetImageSize(request.aspectRatio);
    if (size) out.image_size = size;
    if (request.outputFormat) out.output_format = request.outputFormat;
    // 2026-08-23:端点收 enable_prompt_expansion(OpenAPI 实证);无 negative_prompt。
    if (request.promptExtend !== undefined) {
      out.enable_prompt_expansion = request.promptExtend;
    }
    /*
     * fal-ai/z-image/turbo 没有 quality 键,能表达这根轴的是
     * `acceleration`(none|regular|high,默认 regular,2026-09-01 OpenAPI
     * 实证)—— 语义正好是「速度换质量」:high 最快最糙、none 最慢最好。
     * 映射:low→'high'、high→'none';medium = 端点默认 regular,不送
     * (少一个键少一次方言漂移)。步数不动(默认 8 已是上限)。
     */
    if (request.quality === 'low') out.acceleration = 'high';
    else if (request.quality === 'high') out.acceleration = 'none';
    return out;
  }

  if (id.includes('/wan/')) {
    // image_size 收 {width,height}(OpenAPI 实证;端点未标像素上限,4K 按
    const size =
      customImageSize(request.aspectRatio, request.resolutionTier, {
        maxSide: 4096,
        minSide: 256,
        maxArea: 4096 * 4096,
        multiple: 16,
      }) ?? presetImageSize(request.aspectRatio);
    if (size) out.image_size = size;
    if (request.outputFormat) out.output_format = request.outputFormat;
    if (request.negativePrompt) out.negative_prompt = request.negativePrompt;
    return out;
  }

  if (id.includes('recraft')) {
    // recraft v4 只收 image_size/colors/background_color;无 output_format。
    /*
     * 其中 4:5/5:4/2:3/3:2 是 6 档 preset 表达不了的 —— presetImageSize 会把
     * 4:5 折进 portrait_4_3、5:4 折进 landscape_4_3,选了出的是另一个比例,
     * 就是假开关。端点 image_size 收 {width,height}(OpenAPI 实证),改走
     * customImageSize 精确下发。
     *
     * 预算按端点定 —— customImageSize 缺 tier 会返回 undefined:
     * pro 端点(Quality 档,LQW-56)按 2K 面积下发,兑现卡面的 2K 标;
     * 标准端点照旧按 1K。
     */
    const defaultTier = id.includes('/pro/') ? '2k' : '1k';
    const size =
      customImageSize(request.aspectRatio, request.resolutionTier ?? defaultTier, {
        maxSide: 2048,
        minSide: 256,
        maxArea: 2048 * 2048,
        multiple: 16,
      }) ?? presetImageSize(request.aspectRatio);
    if (size) out.image_size = size;
    return out;
  }

  if (id.includes('fast-sdxl')) {
    // format 字段枚举未实证,不送(png 默认);只翻译 image_size。
    const size = presetImageSize(request.aspectRatio);
    if (size) out.image_size = size;
    return out;
  }

  if (id.includes('flux')) {
    // flux-2 系 / flux-pro v1.1 / flux dev / juggernaut(id 含 'flux';
    // kontext 已在上方分支拦下):image_size 收 {width,height}。flux-2 的
    // x-fal 约束 = max_area 4MP / 边 256..2560 / multiple 16(1K/2K 两档);
    // flux-1 系按 1MP 训练域收边。output_format 仅 jpeg/png。
    const isFlux2 = id.includes('flux-2');
    const size =
      customImageSize(
        request.aspectRatio,
        request.resolutionTier,
        isFlux2
          ? { maxSide: 2560, minSide: 256, maxArea: 4194304, multiple: 16 }
          : {
              maxSide: 1536,
              minSide: 256,
              maxArea: 1024 * 1024,
              multiple: 16,
            }
      ) ?? presetImageSize(request.aspectRatio);
    if (size) out.image_size = size;
    if (request.outputFormat === 'png' || request.outputFormat === 'jpeg') {
      out.output_format = request.outputFormat;
    }
    return out;
  }

  return out;
}

/**
 * 端点 `num_images` 的上限(OpenAPI 实证)。**不是**用户能要几张的上限 ——
 * 用户要 8 张而端点一次只吐 4 张时,这里负责把它拆成 2 次提交(见 `splitBatches`)。
 *
 * 缺省 4:目前经 fal 走的图像端点 OpenAPI 一律 `maximum: 4`
 * (2026-08-15 复核 fal-ai/nano-banana-2 与 /edit)。`NO_NUM_IMAGES_ENDPOINTS`
 * 那批 schema 里压根没这个字段 —— 上限就是 1,一次一张,8 张 = 8 次提交。
 */
const DEFAULT_NUM_IMAGES_CAP = 4;

function numImagesCap(providerModelId: string): number {
  return NO_NUM_IMAGES_ENDPOINTS.has(providerModelId)
    ? 1
    : DEFAULT_NUM_IMAGES_CAP;
}

/** 把总张数拆成每批不超过 cap 的批次(8 / cap 4 → [4,4];8 / cap 1 → 八个 1)。 */
export function splitBatches(total: number, cap: number): number[] {
  const want = Math.max(1, Math.trunc(total));
  const size = Math.max(1, Math.trunc(cap));
  const batches: number[] = [];
  for (let left = want; left > 0; left -= size) {
    batches.push(Math.min(size, left));
  }
  return batches;
}

/**
 * 同时在飞的提交数上限。8 张 / cap 1 的端点会拆出 8 批,一口气全打出去容易
 * 撞供应商的并发闸(429 会让整单失败,而这一单用户已经付过钱了)。4 是
 * 「两批 cap=4 的端点零排队、八批 cap=1 的端点分两轮」的折中。
 */
const MAX_INFLIGHT_BATCHES = 4;

/** 有并发上限的 map —— 结果保持入参顺序(第 1 批的图排在第 2 批前面)。 */
async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  run: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const workers = Array.from(
    { length: Math.min(limit, items.length) },
    async () => {
      for (;;) {
        const index = cursor++;
        if (index >= items.length) return;
        results[index] = await run(items[index], index);
      }
    }
  );
  await Promise.all(workers);
  return results;
}

export const falImages: ImageProviderAdapter & {
  pollIntervalMs?: number;
  budgetMs?: number;
} = {
  slug: 'fal',

  async generate(
    request: ImageDispatchRequest,
    opts: { apiKey: string }
  ): Promise<ImageDispatchResult> {
    // Create Pano(hunyuan_world)不走这里:0045 起它是 media_type='world'
    // 的异步任务(分钟级),链在 fal/videos.ts 的 createPanoAsync。
    // fal 的图生图/编辑家族(qwen-image-edit / nano-banana / gpt-image 编辑形)
    // 统一收 `image_urls` 数组,首个为待编辑主图。纯 t2i 时整字段省略,提交体
    const baseBody: Record<string, unknown> = {
      prompt: request.prompt,
      ...(request.imageUrls && request.imageUrls.length > 0
        ? { image_urls: request.imageUrls }
        : {}),
      // 输出参数四件:按端点家族翻译方言;未知端点返回空对象,提交体
      ...falImageParams(request),
    };
    const imageUrlCap = IMAGE_URL_CAPS[request.providerModelId];
    if (imageUrlCap && Array.isArray(baseBody.image_urls)) {
      baseBody.image_urls = (baseBody.image_urls as string[]).slice(
        0,
        imageUrlCap
      );
    }
    // 单图 i2i 端点(kontext / flux-dev / juggernaut / fast-sdxl)收单数
    // image_url:数组降为首图。
    if (
      SINGLE_IMAGE_URL_ENDPOINTS.has(request.providerModelId) &&
      Array.isArray(baseBody.image_urls)
    ) {
      baseBody.image_url = (baseBody.image_urls as string[])[0];
      delete baseBody.image_urls;
    }

    /** 跑一批:提交 → 等完成 → 取结果 → 下载。批次之间彼此独立。 */
    const runBatch = async (n: number) => {
      const body: Record<string, unknown> = {
        ...baseBody,
        // flux-2 系端点 schema 无 num_images(一次一张),送了有 422 风险;
        // 这批的 cap 恒为 1,所以走不到这一支。
        ...(n > 1 ? { num_images: n } : {}),
      };
      const ticket = await falSubmit(request.providerModelId, body, opts);

      const status = await falAwaitCompletion(ticket, {
        apiKey: opts.apiKey,
        pollIntervalMs: falImages.pollIntervalMs,
        budgetMs: falImages.budgetMs,
      });
      if (status !== 'completed') {
        throw new ProviderError(
          'invalid',
          `fal image request ${ticket.requestId} ended ${status}`
        );
      }

      const result = await falResult(
        ticket.responseUrl,
        opts,
        imageResultSchema
      );
      const items = result.images ?? (result.image ? [result.image] : []);
      if (items.length === 0) {
        throw new ProviderError(
          'invalid',
          'fal image result contained no images'
        );
      }
      /*
       * 安全检查器标记了任一张 → 整批按内容拒绝失败(PROVIDER_REFUSED,
       * 冻结释放),不下载、不入库、不扣费。被标记的那张是纯黑图,当成功
       * 交付就是收了钱给一张黑图(LQW-260)。任一张即整批失败,与下面
       * 「一批失败即整单失败」同一条规则:不交付少几张的半成品。
       */
      const flagged = (result.has_nsfw_concepts ?? []).filter(
        (flag) => flag === true
      ).length;
      if (flagged > 0) {
        throw new ProviderError(
          'refused',
          `fal image flagged by safety checker (request ${ticket.requestId}, ${flagged}/${items.length} images has_nsfw_concepts=true)`
        );
      }

      const images = [];
      for (const item of items) {
        const download = await fetch(item.url);
        if (!download.ok) {
          throw new ProviderError(
            download.status >= 500 ? 'transient' : 'invalid',
            `fal image download ${download.status}`,
            download.status
          );
        }
        const contentType =
          item.content_type ??
          download.headers.get('content-type') ??
          'image/png';
        images.push({
          bytes: new Uint8Array(await download.arrayBuffer()),
          contentType,
          ext: EXT_BY_CONTENT_TYPE[contentType] ?? 'png',
        });
      }
      return { images, requestId: ticket.requestId };
    };

    /*
     * 张数超过端点上限时拆批。一批失败即整单失败(不返回「少给几张」的
     * 半成品):扣费是按 n 张扣的,交付 n-4 张就是收了钱不办事;整单失败
     * 走内核既有的退款/重试路径,用户不吃亏。
     */
    const batches = splitBatches(
      Math.max(1, request.n ?? 1),
      numImagesCap(request.providerModelId)
    );
    const runs = await mapWithConcurrency(
      batches,
      MAX_INFLIGHT_BATCHES,
      (n) => runBatch(n)
    );

    const images = runs.flatMap((run) => run.images);
    const requestIds = runs.map((run) => run.requestId);

    return {
      images,
      costUsd: null, // fal has no in-band cost; see model_price.unit_cost_usd_est
      // 首个 requestId 当 providerTaskId(内核只认一个);全部 id 进
      // responseMeta,排障时能顺着任一批次回到 fal 控制台。
      providerTaskId: requestIds[0],
      responseMeta: {
        requestId: requestIds[0],
        ...(requestIds.length > 1 ? { requestIds, batches } : {}),
        imageCount: images.length,
      },
    };
  },
};
