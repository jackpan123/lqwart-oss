/**
 * fal video adapter — satisfies the shared VideoProviderAdapter contract.
 * Poll-only (webhookCapable false): the workflow's hybrid await degrades to
 * pure backoff polling; fal webhook ingress can be added later without
 * touching the lane. Snapshot.get() fetches the result lazily on COMPLETED
 * to fill unsignedUrls; downloads hit the public fal.media CDN.
 */
import {
  ProviderError,
  type AsyncDispatchRequest,
  type AsyncJobSnapshot,
  type AsyncProviderAdapter,
  type ProviderOpts,
} from '@/platform/kernel/provider';
import { z } from 'zod';

import type { DubLanguageCode } from '@/shared/contracts/dub-languages';
import {
  cuesFromWords,
  normalizeWords,
} from '@/shared/lib/subtitles/cues';
import { formatSrt, srtTextToDataUrl } from '@/shared/lib/subtitles/srt';

import { AUDIO_DIALECTS, type FalDialect } from './audio';
import {
  falFailureDetail,
  falResult,
  falStatus,
  falSubmit,
  falThrowHttpError,
} from './queue';

const QUEUE_BASE = 'https://queue.fal.run';

const falFile = z.object({
  url: z.string().url(),
  content_type: z.string().optional(),
});

/**
 * 结果形状。`video` **既可能是一个对象、也可能是一个数组**。
 *
 * 2026-08-17 上线前逐个拉这批端点的 Output schema 时抓到的:十个里九个是
 * `video: File`,只有 `mirelo-ai/sfx1.6/video-to-video` 是 `video: array<Video>`。
 * 原来的 schema 只认对象 —— 那一单会在**取结果**这一步解析失败,而供应商侧
 * 早已出片、用户的钱也早已扣掉。
 *
 * 所以这里认两种形态,而不是给 mirelo 开一个分支:结果形状是端点自己的事,
 * 下一个上架的端点是哪一种没人能提前保证,宽容解析比逐个登记便宜且安全。
 */
/*
 * `audio` 是 2026-08-17 音频五面上架时加的:那批端点的产物键叫 audio,不叫
 * video(tts / lyria2 / sound-effects / voice-changer 都是 `audio: File`,
 * minimax/voice-clone 是 `audio: File | null` + 一个 custom_voice_id)。
 * 漏了这一支的症状不是报错,是「供应商早已出片、钱也早已扣掉,我们却在取
 * 结果那一步判 no video」——与 mirelo 那次数组形态踩的是同一个坑。
 */
const videoResultSchema = z.object({
  video: z.union([falFile, z.array(falFile)]).optional(),
  videos: z.array(falFile).optional(),
  audio: z.union([falFile, z.array(falFile)]).nullish(),
  /*
   * `audio_file` —— cassetteai/music-generator 的产物键。
   *
   * fal 的音频端点在这一位上**没有统一约定**:ElevenLabs 三条与 lyria 回
   * `audio`,cassetteai 回 `audio_file`,ace-step 也回 `audio`。少认一个键的
   * 后果不是报错,是**「供应商成功、我们判无产物而失败」** —— 用户的钱扣了、
   * 曲子在 fal 那边好好地生成了,我们这边一张失败卡。
   *
   * 所以新接一条音频端点时,第一件事是拉它的 OpenAPI 看 Output 的键名,
   * 而不是假定它跟上一条一样。
   */
  audio_file: z.union([falFile, z.array(falFile)]).nullish(),
  /*
   * `world_file` —— fal-ai/hunyuan_world/image-to-world(World 域 0044)的
   * 产物键:一份可漫游 3D 世界文件(单对象,非数组)。少认这个键的症状
   * 与 audio_file 那次相同:「供应商成功、我们判无产物而失败」。
   */
  world_file: z.union([falFile, z.array(falFile)]).nullish(),
  /*
   * `image` —— fal-ai/hunyuan_world(pano,0045 起走异步车道)的产物键:
   * 单张等距柱状全景 PNG。`images` 是 z-image 底图(pano 前置链)的产物键
   * —— z.object 会剥掉 schema 外的键,不声明它,createPanoAsync 就永远读到
   * undefined(静默,不报错)。
   */
  image: z.union([falFile, z.array(falFile)]).nullish(),
  images: z.array(falFile).nullish(),
  /*
   * `custom_voice_id` —— minimax/voice-clone 与 minimax/voice-design 的
   * **真正产物**(可复用音色的 id),预览 mp3 只是搭头。此前 schema 没有
   * 这一键,z.object 解析时把它静默剥掉 —— 用户花 12 分买回一段试听,音色
   * 7 天后被供应商回收。带上它并经 responseMeta 交给 executor 落 user_voice
   * (0042),这一位才闭环。
   */
  custom_voice_id: z.string().nullish(),
  /*
   * `text` / `chunks` / `inferred_languages` —— fal-ai/whisper(0109)的
   * 产物键:这条端点**没有媒体文件产物**,产物就是转写 JSON 本身。
   * chunks 在 `chunk_level:'word'` 下是词级(fal/audio.ts 方言钉死),
   * timestamp = [start, end] 浮点秒。少认这几键的症状与 audio_file 那次
   * 相同:z.object 静默剥掉 → 「供应商成功、我们判无产物而失败」。
   */
  text: z.string().nullish(),
  chunks: z
    .array(
      z.object({
        timestamp: z.array(z.number()).nullish(),
        text: z.string(),
      })
    )
    .nullish(),
  inferred_languages: z.array(z.string()).nullish(),
});

/**
 * fal queue request URLs are rooted at the APP id, not the full endpoint
 * path: submitting to fal-ai/veo3.1/lite yields request URLs under
 * fal-ai/veo3.1/requests/… (the /lite sub-route 405s — learned in prod).
 * The submit response's status_url is authoritative, so we extract the app
 * root from IT and encode "<appRoot>::<requestId>" as the provider task id;
 * get()/download reconstruct from that. Opaque to the kernel either way.
 */
const statusUrlFor = (appRoot: string, requestId: string) =>
  `${QUEUE_BASE}/${appRoot}/requests/${requestId}/status`;
const responseUrlFor = (appRoot: string, requestId: string) =>
  `${QUEUE_BASE}/${appRoot}/requests/${requestId}`;

const appRootFromStatusUrl = (statusUrl: string): string | null => {
  const match = statusUrl.match(
    /^https:\/\/queue\.fal\.run\/(.+)\/requests\/[^/]+\/status$/
  );
  return match ? match[1] : null;
};

const encodeTaskId = (appRoot: string, requestId: string) =>
  `${appRoot}::${requestId}`;
const decodeTaskId = (
  taskId: string
): { appRoot: string; requestId: string } => {
  const idx = taskId.lastIndexOf('::');
  if (idx < 0) throw new ProviderError('invalid', `malformed fal task id`);
  return { appRoot: taskId.slice(0, idx), requestId: taskId.slice(idx + 2) };
};

/**
 * duration 的端点方言(2026-08-19 全池逐端点拉 fal OpenAPI 实证,0046 批):
 *
 *   veo3 / veo3.1 系          `duration: "4s" | "6s" | "8s"`(带 s 的字符串枚举)
 *   xai grok / minimax h3 /
 *   google gemini / alibaba /
 *   pixverse c1·v6 / vidu /
 *   flux-3 / wan v2.7 /
 *   lightricks ltx-2.5        `duration: integer`(0069 批 OpenAPI 实证)
 *   seedance 全系 / kling 全系 /
 *   hailuo / pixverse v5 /
 *   wan-25-preview / wan v2.6 `duration: "5"`(**不带 s** 的数字字符串枚举)
 *
 * 三种形一个都不能混:送错类型/多个 s 都是 422 终态失败,而那一单用户已经
 * 付过钱了。ltx-2.3 与 wan/v2.2-a14b 没有 duration 字段(num_frames 制),
 * 走方言表的专用 build,不进这里。
 *
 * 未知端点回落 "Ns" 形(引入这段之前的行为),不给新端点静默换一种方言。
 */
function durationFor(
  providerModelId: string,
  seconds: number
): string | number {
  const n = Math.round(seconds);
  if (/veo/.test(providerModelId)) {
    // 枚举只有 4/6/8:落到最近的那一档,而不是发一个必被拒的 "5s"。
    const allowed = [4, 6, 8];
    const nearest = allowed.reduce((best, value) =>
      Math.abs(value - seconds) < Math.abs(best - seconds) ? value : best
    );
    return `${nearest}s`;
  }
  if (
    /^(xai|google|alibaba|blackforestlabs)\//.test(providerModelId) ||
    // h3 / h3-max / h3-max-turbo 三条(0083)同一形:整数秒。
    /^minimax\/h3(?:-max(?:-turbo)?)?\//.test(providerModelId) ||
    /^fal-ai\/(pixverse\/(c1|v6)|vidu)\//.test(providerModelId) ||
    /^fal-ai\/wan\/v2\.7\//.test(providerModelId) ||
    // LTX 2.5(0069):duration 是整数枚举 6..20(+'auto'),与 2.3 的
    // num_frames 方言不同代 —— 2.3 走方言表专用 build,2.5 走这里。
    /^lightricks\//.test(providerModelId) ||
    /grok/.test(providerModelId)
  ) {
    return n;
  }
  if (
    /^(bytedance|wan)\//.test(providerModelId) ||
    /^fal-ai\/(bytedance\/seedance|kling-video|minimax|pixverse|wan-25-preview)\//.test(
      providerModelId
    )
  ) {
    return String(n);
  }
  return `${n}s`;
}

/* ------------------------------------------------------------------ *
 * 端点方言表(2026-08-17 逐个拉 fal OpenAPI 实证)
 *
 * 视频工具面那批 video-to-video 端点,入参彼此毫无共性:主输入有的叫
 * `video_url`、有的还要配一张 `image_url`;提示词有的必填、有的叫
 * `text_prompt`;各家还各有自己的档位键(`relit_cond_type` / `mask_prompt` /
 * `upscale_factor` …)。通用组装那一套(prompt+duration+resolution+…)对它们
 * **一个都不成立** —— 多送一个未知字段就是 422 终态失败,而那一单用户已经
 * 付过钱了。
 *
 * 所以:命中方言表的端点由自己的 builder 全权组装载荷;表外的端点(既有的
 * i2v/t2v 三模型)原样走下面的通用分支,行为零变化。
 *
 * `toolParams` 的键是**中性语义名**,由表单层给(见 config/tools/video-forms.ts);
 * 「哪个端点吃什么键」这个判断只活在这张表里。
 * ------------------------------------------------------------------ */

type Payload = Record<string, unknown>;

/** 只在值确实存在时落键 —— 未知/空字段一律不下发。 */
const put = (
  payload: Payload,
  key: string,
  value: unknown,
  allow: (v: unknown) => boolean = (v) => v !== undefined && v !== null
): void => {
  if (allow(value)) payload[key] = value;
};

const str = (v: unknown): v is string => typeof v === 'string' && v.length > 0;

/**
 * 把自家媒体域上的图片换成边缘变换后的 JPEG(宽 ≤2048、质量 90)。
 *
 * fal `bytedance/dreamactor/v2` 对 image_url 有 **4,928,307 字节**的硬上限
 * motion-control 照收,dreamactor 直接 422 `file_too_large`,钱退但一单白等)。
 * 303KB。只认媒体域上的 png/jpg/webp,别的 URL 原样;`onerror=redirect`
 * 让变换失败时回落原图,与 shared/lib/media-transform 同一条纪律。
 */
const MEDIA_ORIGIN = (() => {
  try {
    const base = process.env.NEXT_PUBLIC_MEDIA_BASE_URL;
    return base ? new URL(base).origin : '';
  } catch {
    return '';
  }
})();
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const MEDIA_ORIGIN_RE = MEDIA_ORIGIN
  ? new RegExp(`^${escapeRe(MEDIA_ORIGIN)}(/.+\\.(?:png|jpe?g|webp))(?:\\?.*)?$`, 'i')
  : null;
/** Uses Cloudflare image resizing on the media origin to keep inputs under provider limits. */
const boundedImageUrl = (url: unknown, maxWidth = 2048): unknown => {
  if (!str(url) || !MEDIA_ORIGIN_RE) return url;
  const m = MEDIA_ORIGIN_RE.exec(url);
  if (!m) return url;
  return `${MEDIA_ORIGIN}/cdn-cgi/image/width=${maxWidth},quality=90,format=jpeg,onerror=redirect${m[1]}`;
};
const num = (v: unknown): v is number => typeof v === 'number';
const bool = (v: unknown): v is boolean => typeof v === 'boolean';

/**
 * Replace Character 的 Kling O1 面(0089)—— Full Body / Face Only 两段提示词模板。
 * 端点原话「Use @Image1 … to reference images in order」,角色图就是 image_urls[0]。
 */
const REPLACE_CHARACTER_PROMPTS: Record<'body' | 'face', string> = {
  body:
    'Replace the main character in the video with the person shown in @Image1. ' +
    'Keep the body shape, outfit, hairstyle and overall look of @Image1. ' +
    'Preserve the original motion, pose timing, camera framing, lighting and background exactly; ' +
    'change nothing else in the scene.',
  face:
    'Replace only the face of the main character in the video with the face in @Image1, ' +
    'keeping the identity, skin tone and facial features of @Image1. ' +
    'Keep the original head motion, expressions, lip movement and timing. ' +
    'Do not change the hair, body, clothing, background, lighting or camera.',
};
const replaceCharacterPrompt = (type: string): string =>
  type === 'face'
    ? REPLACE_CHARACTER_PROMPTS.face
    : REPLACE_CHARACTER_PROMPTS.body;

/** `fal-ai/wan/v2.2-14b/animate/*` 的 resolution 枚举(OpenAPI 2026-09-10)。 */
const WAN_ANIMATE_RESOLUTIONS: ReadonlySet<string> = new Set([
  '480p',
  '580p',
  '720p',
]);

/**
 * `fal-ai/bytedance-upscaler/upscale/video`(0104 vCube)下发的档:端点枚举
 * 1080p|2k|4k|6k|8k 与 24..120fps 里,只放价表登记了的 1080p / 2k / 4k × 30 / 60fps。
 */
const VCUBE_TARGET_RESOLUTIONS: ReadonlySet<string> = new Set([
  '1080p',
  '2k',
  '4k',
]);
const VCUBE_TARGET_FPS: ReadonlySet<number> = new Set([30, 60]);

/* ------------------------------------------------------------------ *
 * 尾帧的端点方言(2026-09-08 Frame to Video 账本 🔴-1,逐端点 OpenAPI 实证)
 *
 * i2v 那批 38 条端点里 20 条收尾帧,键名三种形:
 *   `end_image_url`   seedance 全系(2.0/fast/mini/2.5/v1/v1.5 pro)、
 *                     kling o1·o3·v2.6·v3、alibaba/wan-3.0*、fal-ai/wan v2.2·v2.7、
 *                     minimax hailuo-02、minimax/h3、vidu q2·q3、
 *                     google gemini-omni-flash v1.1、lightricks ltx-2.5
 *   `tail_image_url`  kling v2.5-turbo(v2.1 pro 也是,但我们上的是 standard)
 *   专用端点          veo3.1(/lite)`…/first-last-frame-to-video`
 *                     (first_frame_url / last_frame_url);flux-3
 *                     `…/first-last-frame-to-video`(start_image_url / end_image_url)
 *                     —— 这两家 i2v 端点没有尾帧键,带尾帧时换端点提交。
 *                     pixverse c1·v6·v5 同理:带尾帧换 `…/transition`
 *                     (first_image_url / end_image_url,与 i2v 同价)。
 * 其余(grok / happyhorse / kling v2.1 standard / hailuo-2.3 /
 * wan 2.5·2.6 / gemini-omni-flash 老款 / ltx-2.3 / veo3)没有任何尾帧形:
 * 收到尾帧必须 invalid 拒绝 —— 此前尾帧在表单层就被丢掉,「Add an end frame」
 * 是装饰位;静默丢掉正是那条账的病根,不能再来一次。
 * ------------------------------------------------------------------ */

const END_IMAGE_URL_ENDPOINTS: RegExp[] = [
  /^bytedance\/seedance-2\.[05]\/(?:fast\/|mini\/)?image-to-video$/,
  /^fal-ai\/bytedance\/seedance\/v1(?:\.5)?\/pro\/image-to-video$/,
  /^fal-ai\/kling-video\/(?:o1|o3|v2\.6|v3)\//,
  /^alibaba\/wan-3\.0/,
  /^fal-ai\/wan\/v2\.(?:2-a14b|7)\//,
  /^fal-ai\/minimax\/hailuo-02\//,
  /^minimax\/h3(?:-max(?:-turbo)?)?\//,
  /^fal-ai\/vidu\/q[23]\//,
  /^google\/gemini-omni-flash\/v1\.1\//,
  /^lightricks\/ltx-2\.5\//,
];

/**
 * 起始帧的键名(通用分支既有的三分法,抽出来给尾帧形复用):qwen 编辑家族
 * 吃 image_urls 数组(不在这里);kling v3 / v2.6 / o1 三代与 alibaba/wan-3.0*
 * 吃 `start_image_url`(o3 又回到 image_url,0046/0054 批 OpenAPI 实证);
 * 其余吃 `image_url`。
 */
const startImageKey = (providerModelId: string): string =>
  /^fal-ai\/kling-video\/(v3|v2\.6|o1)\//.test(providerModelId) ||
  /^alibaba\/wan-3\.0/.test(providerModelId)
    ? 'start_image_url'
    : 'image_url';

/**
 * 带尾帧时的提交形:目标端点 + 首/尾帧键名。`null` = 该端点没有任何尾帧形。
 */
function endFrameShape(
  providerModelId: string
): { endpoint: string; firstKey: string; lastKey: string } | null {
  if (/^fal-ai\/kling-video\/v2\.5-turbo\//.test(providerModelId)) {
    return {
      endpoint: providerModelId,
      firstKey: 'image_url',
      lastKey: 'tail_image_url',
    };
  }
  if (END_IMAGE_URL_ENDPOINTS.some((re) => re.test(providerModelId))) {
    return {
      endpoint: providerModelId,
      firstKey: startImageKey(providerModelId),
      lastKey: 'end_image_url',
    };
  }
  if (/^fal-ai\/veo3\.1(?:\/lite)?\/image-to-video$/.test(providerModelId)) {
    return {
      endpoint: providerModelId.replace(
        /image-to-video$/,
        'first-last-frame-to-video'
      ),
      firstKey: 'first_frame_url',
      lastKey: 'last_frame_url',
    };
  }
  if (/^fal-ai\/pixverse\/(?:c1|v6|v5)\/image-to-video$/.test(providerModelId)) {
    return {
      endpoint: providerModelId.replace(/image-to-video$/, 'transition'),
      firstKey: 'first_image_url',
      lastKey: 'end_image_url',
    };
  }
  if (providerModelId === 'blackforestlabs/flux-3/image-to-video') {
    return {
      endpoint: 'blackforestlabs/flux-3/first-last-frame-to-video',
      firstKey: 'start_image_url',
      lastKey: 'end_image_url',
    };
  }
  return null;
}

/**
 * Dub Video 目标语言 → HeyGen `output_language` 枚举原文(fal OpenAPI 2026-09-24)。
 * 键集合 = shared/contracts/dub-languages.ts 的 22 个 code(单测断言);Record 类型
 * 让漏一条在编译期就报错。es_419(Latin America)端点无此项,用 Spanish (Mexico) 顶替。
 */
export const HEYGEN_OUTPUT_LANGUAGE: Record<DubLanguageCode, string> = {
  en: 'English (United States)',
  zh_cn: 'Chinese (Mandarin, Simplified)',
  ja: 'Japanese (Japan)',
  ko: 'Korean (Korea)',
  pt: 'Portuguese (Portugal)',
  pt_br: 'Portuguese (Brazil)',
  es: 'Spanish (Spain)',
  es_419: 'Spanish (Mexico)',
  de: 'German (Germany)',
  fr: 'French (France)',
  it: 'Italian (Italy)',
  ru: 'Russian (Russia)',
  th: 'Thai (Thailand)',
  ar: 'Arabic',
  tr: 'Turkish (Türkiye)',
  vi: 'Vietnamese (Vietnam)',
  id: 'Indonesian (Indonesia)',
  ta: 'Tamil (India)',
  ml: 'Malayalam (India)',
  kn: 'Kannada (India)',
  gu: 'Gujarati (India)',
  hi: 'Hindi (India)',
};

const DIALECTS: FalDialect[] = [
  {
    // https://fal.ai/models/bytedance/seedance-2.0/reference-to-video/api
    match: /^bytedance\/seedance-2\.0\/(?:fast\/)?reference-to-video$/,
    build: (req, tp) => {
      const out: Payload = { prompt: req.prompt };
      const images = Array.isArray(tp.referenceImageUrls)
        ? tp.referenceImageUrls.filter(str)
        : [];
      /*
       * 视频 / 音频参考:
       * video_urls ≤3、audio_urls ≤3、image_urls ≤9,三类合计 ≤12;端点要求
       * **至少一张图或一段视频**(只有音频会拒)。提示词里用 @Image1 / @Video1 /
       * @Audio1 指代。
       */
      const videos = Array.isArray(tp.referenceVideoUrls)
        ? tp.referenceVideoUrls.filter(str)
        : [];
      const audios = Array.isArray(tp.referenceAudioUrls)
        ? tp.referenceAudioUrls.filter(str)
        : [];
      if (images.length > 9 || videos.length > 3 || audios.length > 3) {
        throw new ProviderError(
          'invalid',
          'Seedance reference video takes up to 9 images, 3 videos and 3 audio files.'
        );
      }
      if (images.length + videos.length === 0) {
        throw new ProviderError(
          'invalid',
          'Seedance reference video requires at least one reference image or video.'
        );
      }
      if (images.length > 0) out.image_urls = images;
      if (videos.length > 0) out.video_urls = videos;
      if (audios.length > 0) out.audio_urls = audios;
      if (req.durationSeconds !== undefined)
        out.duration = String(req.durationSeconds);
      put(out, 'resolution', req.resolution, str);
      put(out, 'aspect_ratio', req.aspectRatio, str);
      put(out, 'generate_audio', req.generateAudio, bool);
      return out;
    },
  },
  {
    /*
     * Veo 3.1 参考图生视频(0103,LQW-74;queue OpenAPI 2026-09-29):Quality 档
     * fal-ai/veo3.1/reference-to-video 与 Fast 档 fal-ai/veo3.1/fast/reference-to-video
     * 入参同形 —— required prompt + image_urls;duration 只收 "8s";resolution
     * 720p|1080p|4k;aspect_ratio 16:9|9:16;generate_audio;**没有 seed**(ownsSeed)。
     * (计费同一个数),这里照端点唯一合法值发。Fast 参考图 + 4K 先不放(fal 价目没写
     * 这一档的价,owner 决策清单 LQW-185)—— 表单层已按 video-references 收口,这里再挡一道。
     */
    match: /^fal-ai\/veo3\.1\/(?:fast\/)?reference-to-video$/,
    ownsSeed: true,
    build: (req, tp) => {
      const images = Array.isArray(tp.referenceImageUrls)
        ? tp.referenceImageUrls.filter(str)
        : [];
      if (images.length === 0 || images.length > 3) {
        throw new ProviderError(
          'invalid',
          'Veo 3.1 reference video takes 1 to 3 reference images.'
        );
      }
      if (
        /\/fast\//.test(req.providerModelId) &&
        req.resolution?.trim().toLowerCase() === '4k'
      ) {
        throw new ProviderError(
          'invalid',
          'Veo 3.1 Fast with reference images supports 720p or 1080p.'
        );
      }
      const out: Payload = {
        prompt: req.prompt,
        image_urls: images,
        duration: '8s',
      };
      put(out, 'resolution', req.resolution, str);
      put(out, 'aspect_ratio', req.aspectRatio, str);
      put(out, 'generate_audio', req.generateAudio, bool);
      return out;
    },
  },
  {
    /*
     * LTX 2.5 Audio-to-Video
     * —— required: audio_url(2–20s,pro ≤10s);image_url 可选首帧,缺省时
     * prompt 必填;aspect_ratio auto|16:9|9:16;**没有** resolution / duration
     * 字段(输出 1080p,按输入音频秒数计费),所以这两位一律不落。
     * schema 有 seed?没有 —— ownsSeed。
     */
    match: /^lightricks\/ltx-2\.5\/audio-to-video\/(?:fast|pro)$/,
    ownsSeed: true,
    build: (req) => {
      if (!str(req.audioUrl)) {
        throw new ProviderError(
          'invalid',
          'Audio-to-video needs an audio file.'
        );
      }
      if (!str(req.imageUrl) && !str(req.prompt)) {
        throw new ProviderError(
          'invalid',
          'Audio-to-video needs a prompt or a start frame.'
        );
      }
      const out: Payload = { audio_url: req.audioUrl };
      put(out, 'prompt', req.prompt, str);
      put(out, 'image_url', req.imageUrl, str);
      put(out, 'aspect_ratio', req.aspectRatio, str);
      return out;
    },
  },
  // 音频五面的方言活在 fal/audio.ts —— 同一张表、不同的域(见那边的头注)。
  ...AUDIO_DIALECTS,
  {
    /*
     * Create 3D World(World 域,0044)—— required: image_url(等距柱状
     * pano)+ classes + labels_fg1 + labels_fg2(OpenAPI 实证,三个标签串
     * 都是 required)。schema **没有 seed**,故 ownsSeed。
     *
     * labels 是 HunyuanWorld 的前景分层提示(命中的物体被抬成独立网格层;
     * 不命中 = 不分层,无害)。表单层用中性名 classes / labelsFg1 / labelsFg2
     * 透传,缺省给一组通用值 —— 这三位是端点 required,空着是 422 而钱已扣。
     */
    match: /^fal-ai\/hunyuan_world\/image-to-world$/,
    ownsSeed: true,
    build: (req, tp) => ({
      image_url: req.imageUrl,
      classes: str(tp.classes) ? tp.classes : 'outdoor',
      labels_fg1: str(tp.labelsFg1) ? tp.labelsFg1 : 'tree, building',
      labels_fg2: str(tp.labelsFg2) ? tp.labelsFg2 : 'rock, plant',
      /*
       * ⚠️ 不送 `export_drc`:2026-08-19 双跑实拍(同图同标签,一次不带、
       * 一次 true),两次产物**字节数完全相同**(286,135,264,zip 内是三层
       * 未压缩 PLY)—— 端点无视这个开关。送一个没有效果的键违反「不留
       * 骗人的键」纪律(lyria3 negative_prompt 同案)。产物尺寸问题由
       * executor 侧兜(2Gi 内存 + 400MB world 闸)。
       */
    }),
  },
  {
    // Edit Video —— required: prompt, video_url
    match: /^fal-ai\/kling-video\/o1\/video-to-video\/edit$/,
    build: (req, tp) => {
      /*
       * Replace Character 的 Kling O1 面走同一条端点:
       * 提示词模板 + 角色图作 @Image1。判据 = toolParams.replaceType 在场
       * 用户在这一面没有提示词框,prompt 全由模板生成;源片原声默认保留
       */
      if (str(tp.replaceType) && str(req.imageUrl)) {
        const out: Payload = {
          prompt: replaceCharacterPrompt(tp.replaceType),
          video_url: req.videoUrl,
          image_urls: [req.imageUrl],
          keep_audio: typeof tp.keepAudio === 'boolean' ? tp.keepAudio : true,
        };
        return out;
      }
      const out: Payload = { prompt: req.prompt, video_url: req.videoUrl };
      put(out, 'keep_audio', tp.keepAudio, bool);
      /*
       * 参考图(2026-09-01 批④):端点 schema 原话「Reference images for
       * style/appearance. Reference in prompt as @Image1… Maximum 4 total」。
       * 面上的参考区收进 toolParams.referenceImageUrls(refsParam 先例),
       * 这里翻成 image_urls;>4 张在这兜一刀 —— 超发是 422 而钱已扣。
       */
      const refs = Array.isArray(tp.referenceImageUrls)
        ? tp.referenceImageUrls.filter(str).slice(0, 4)
        : [];
      if (refs.length > 0) out.image_urls = refs;
      return out;
    },
  },
  /*
   * Edit Video 池第一批:五条
   * 编辑端点各自的方言。共同点:required = prompt + video_url;分辨率是端点
   * **参数**(不是端点档,Kling O1 / 3.0 Omni 那种才换端点),按请求的
   * resolution 发,没给按装饰表登记的唯一档发(与价的 fail-closed 同档)。
   */
  {
    // Gemini Omni Flash 1.1 edit —— resolution 360p|720p|1080p|4k,默认 720p。
    match: /^google\/gemini-omni-flash\/v1\.1\/edit$/,
    build: (req) => ({
      prompt: req.prompt,
      video_url: req.videoUrl,
      resolution: str(req.resolution) ? req.resolution : '720p',
    }),
  },
  {
    /*
     * Wan 2.7 edit —— resolution 720p|1080p(默认 1080p,我们面上默认 720p 所以
     * 上限 —— 多给只发第一张);duration 0 = 跟源片,不发。
     */
    match: /^fal-ai\/wan\/v2\.7\/edit-video$/,
    build: (req, tp) => {
      const out: Payload = {
        prompt: req.prompt,
        video_url: req.videoUrl,
        resolution: str(req.resolution) ? req.resolution : '720p',
      };
      if (typeof tp.keepAudio === 'boolean') {
        out.audio_setting = tp.keepAudio ? 'origin' : 'auto';
      }
      const refs = Array.isArray(tp.referenceImageUrls)
        ? tp.referenceImageUrls.filter(str)
        : [];
      if (refs.length > 0) out.reference_image_url = refs[0];
      return out;
    },
  },
  {
    /*
     * HappyHorse edit —— resolution 720p|1080p;audio_setting auto|origin(面上
     * `Keep Original Sound` 开关 → origin);reference_image_urls ≤5,提示词里
     * @Image1…@Image5。
     */
    match: /^alibaba\/happy-horse\/video-edit$/,
    build: (req, tp) => {
      const out: Payload = {
        prompt: req.prompt,
        video_url: req.videoUrl,
        resolution: str(req.resolution) ? req.resolution : '720p',
      };
      if (typeof tp.keepAudio === 'boolean') {
        out.audio_setting = tp.keepAudio ? 'origin' : 'auto';
      }
      const refs = Array.isArray(tp.referenceImageUrls)
        ? tp.referenceImageUrls.filter(str).slice(0, 5)
        : [];
      if (refs.length > 0) out.reference_image_urls = refs;
      return out;
    },
  },
  {
    // Grok Imagine edit —— resolution auto|480p|720p;源片压到 854×480、截 8 s,
    // 面上只露 480p(价也只登记 480p / 720p 两档,发哪档扣哪档)。
    match: /^xai\/grok-imagine-video\/edit-video$/,
    build: (req) => ({
      prompt: req.prompt,
      video_url: req.videoUrl,
      resolution: str(req.resolution) ? req.resolution : '480p',
    }),
  },
  {
    /*
     * Kling 3.0 Omni edit(o3/standard 端点 = 720p)—— 与 O1 edit 同形:prompt /
     * video_url / keep_audio / image_urls(≤4)。端点 keep_audio 默认 **true**,
     * 所以缺省发 true;显式传了布尔照传。shot_type 走端点缺省。1080p 换 pro 端点
     * 见 klingOmniEditEndpoint。
     */
    match: /^fal-ai\/kling-video\/o3\/standard\/video-to-video\/edit$/,
    build: (req, tp) => {
      const out: Payload = {
        prompt: req.prompt,
        video_url: req.videoUrl,
        keep_audio: typeof tp.keepAudio === 'boolean' ? tp.keepAudio : true,
      };
      const refs = Array.isArray(tp.referenceImageUrls)
        ? tp.referenceImageUrls.filter(str).slice(0, 4)
        : [];
      if (refs.length > 0) out.image_urls = refs;
      return out;
    },
  },
  {
    /*
     * LTX 2.3 Retake—— required: video_url, prompt;
     * retake_mode replace_audio|replace_video|replace_audio_and_video;
     * start_time 0..20、duration 2..20。越界夹回而不是送一个必被拒的值。
     *
     * LQW-38:面上是 0.1 s 精度的内联选段 —— 精确选段秒数走
     * toolParams.retakeSeconds(一位小数、夹 2–20),提交体一等字段 duration
     * 是 ceil(选段)(计价秒,内核 billableSeconds 读它);没有精确键才回落
     * duration。start_time 一位小数。fal 的 prompt 字段 `minLength:1`,空串
     * 必被 422 拒收(2026-09-27 fal OpenAPI 实测,LQW-158);Audio only 模式
     * 面上允许空提示词(LQW-38),空提示词时适配器代填一个中性默认句,
     * 非空时原样透传——同一套写法见本文件 Extend Video 分支。
     */
    match: /^fal-ai\/ltx-2\.3\/retake-video$/,
    build: (req, tp) => {
      const round1 = (value: number) => Math.round(value * 10) / 10;
      const out: Payload = {
        prompt: str(req.prompt)
          ? req.prompt
          : 'Keep the audio natural and consistent with the scene.',
        video_url: req.videoUrl,
      };
      const mode = str(tp.retakeMode) ? tp.retakeMode : 'replace_audio_and_video';
      out.retake_mode = [
        'replace_audio',
        'replace_video',
        'replace_audio_and_video',
      ].includes(mode)
        ? mode
        : 'replace_audio_and_video';
      const start = Number(tp.startTime);
      out.start_time = Number.isFinite(start)
        ? round1(Math.min(20, Math.max(0, start)))
        : 0;
      const precise = Number(tp.retakeSeconds);
      const seconds =
        tp.retakeSeconds !== undefined &&
        tp.retakeSeconds !== null &&
        Number.isFinite(precise) &&
        precise > 0
          ? precise
          : num(req.durationSeconds)
            ? req.durationSeconds
            : 5;
      out.duration = round1(Math.min(20, Math.max(2, seconds)));
      return out;
    },
  },
  {
    /*
     * Relight Video —— required 数组里只有 video_url,但**条件必填写在字段
     * 描述里**:
     *   relit_cond_img_url  'ref'/'hdr'/'bg' 必需(背景/参考图)
     *   relight_parameters  'ic' 必需
     * 2026-08-17 线上首测两单双双 PROVIDER_FAILED,就是漏了这一层 ——
     * 只读 `required` 数组不够,条件依赖得读描述。
     *
     * 'ic'(IC-Light)把用户那句话包进 `relight_parameters.relight_prompt`;
     * 顶层 prompt 仍然给(端点用它自动配字幕),两者不冲突。
     *
     * 2026-09-01 批④起 relight 面不再只用 'ic':灯光画廊有参考图
     * (预设原件/用户上传)时 workbench 送 'ref' + relit_cond_img_url
     * (端点描述:ref/hdr/bg 三档条件必填这张图),纯 prompt 才回 'ic' ——
     * 本分支早已兼容,mode 逐单随 toolParams 来。
     */
    match: /^fal-ai\/lightx\/relight$/,
    build: (req, tp) => {
      const out: Payload = { video_url: req.videoUrl };
      put(out, 'prompt', req.prompt, str);
      const mode = str(tp.relightMode) ? tp.relightMode : 'ic';
      out.relit_cond_type = mode;
      put(out, 'relit_cond_img_url', tp.referenceImageUrl, str);
      if (mode === 'ic') {
        out.relight_parameters = {
          // 没填提示词时给一个中性光照描述 —— 这一位不能空着(端点必填)。
          relight_prompt: str(req.prompt)
            ? req.prompt
            : 'natural soft lighting',
          ...(str(tp.bgSource) ? { bg_source: tp.bgSource } : {}),
        };
      }
      return out;
    },
  },
  {
    // (备选,当前无面在用)void-video-inpainting 是物体移除语义:
    // mask_prompt 文字描述要移除什么。VFX 面 2026-08-18 起改走 wan-vace。
    match: /^fal-ai\/void-video-inpainting$/,
    build: (req, tp) => {
      const out: Payload = { prompt: req.prompt, video_url: req.videoUrl };
      put(out, 'mask_prompt', tp.maskPrompt, str);
      return out;
    },
  },
  {
    /*
     * VFX(2026-08-18,迁移 0040)—— wan-vace-14b 的 inpainting 档:
     * required 只有 prompt;mask_image_url 是**静态引导 mask**(白=重绘、
     * 黑=保留,前端把用户画的「保留区」反相导出),模型自己扩成 mask 视频;
     * ref_image_urls 就是这一面的 Target Look。跟随源片的帧数与帧率 ——
     * 不跟随时 num_frames 默认 81,输出与源片对不上。
     */
    match: /^fal-ai\/wan-vace-14b$/,
    build: (req, tp) => {
      const out: Payload = {
        prompt: req.prompt,
        task: 'inpainting',
        video_url: req.videoUrl,
        match_input_num_frames: true,
        match_input_frames_per_second: true,
      };
      put(out, 'mask_image_url', tp.maskImageUrl, str);
      /*
       * Resolution 卡(2026-09-01 批④):端点 `resolution` 枚举
       * auto|240p|360p|480p|580p|720p(默认 auto = 跟随源片)。面上那张卡
       * 只放我们真有的 480p|720p 两档(data.ts VFX_RESOLUTION),值经
       * toolParams.maxResolution 原样透传 —— 词表就是端点词表,不再翻译。
       */
      put(out, 'resolution', tp.maxResolution, str);
      const refs = Array.isArray(tp.referenceImageUrls)
        ? tp.referenceImageUrls.filter(str)
        : [];
      if (refs.length > 0) out.ref_image_urls = refs;
      return out;
    },
  },
  {
    // Motion Sync(wan2-2 条)—— required: image_url(主体), video_url(动作参考)
    match: /^fal-ai\/wan-motion$/,
    build: (req, tp) => {
      const out: Payload = {
        image_url: req.imageUrl,
        video_url: req.videoUrl,
      };
      put(out, 'prompt', req.prompt, str);
      put(out, 'enhance_identity', tp.enhanceIdentity, bool);
      // Orientation):Character-Guided=true(把动作适配到角色身材比例,
      put(out, 'adapt_motion', tp.adaptMotion, bool);
      return out;
    },
  },
  {
    /*
     * Motion Sync(kling 两条,0047)—— v3/v2.6 × standard/pro 四端点同一
     * 输入形:required 是 image_url + video_url + **character_orientation**
     * (枚举 image|video)。第三个 required 不给默认值就是 422 而钱已扣,
     * 所以这里兜 'video'(= 面上的 Exact 档,端点示例值同款):
     *   Exact   → 'video'(朝向跟参考视频,复杂动作,≤30s)
     *   Partial → 'image'(朝向跟主体图,跟随镜头运动,≤10s)
     * keep_original_sound 端点默认 true,用户没动开关就不落键。
     * schema **无 seed** → ownsSeed(补了是 422)。
     */
    match: /^fal-ai\/kling-video\/(v3|v2\.6)\/(standard|pro)\/motion-control$/,
    ownsSeed: true,
    build: (req, tp) => {
      const out: Payload = {
        image_url: req.imageUrl,
        video_url: req.videoUrl,
        character_orientation: str(tp.characterOrientation)
          ? tp.characterOrientation
          : 'video',
      };
      put(out, 'prompt', req.prompt, str);
      put(out, 'keep_original_sound', tp.keepOriginalSound, bool);
      return out;
    },
  },
  {
    /*
     * LTX 2.3(0046)—— i2v/t2v 都没有 duration 字段:秒数 = num_frames ÷
     * frames_per_second。fps 显式钉 25,秒数换算才成立(不钉的话端点默认
     * fps 变了秒数就漂)。`resolution` 字段在这对端点上是**画幅枚举**
     * (landscape_16_9 …)不是清晰度档,不摆不发(i2v 默认 auto 跟源图,
     * t2v 默认 landscape_16_9)。generate_audio 有(默认开)。
     */
    match: /^fal-ai\/ltx-2\.3-quality\/(image|text)-to-video$/,
    build: (req) => {
      const out: Payload = {
        prompt: req.prompt,
        num_frames: Math.round((req.durationSeconds ?? 6) * 25),
        frames_per_second: 25,
      };
      put(out, 'image_url', req.imageUrl, str);
      put(out, 'generate_audio', req.generateAudio, bool);
      return out;
    },
  },
  {
    /*
     * Wan 2.2(0046)—— 同样没有 duration 字段:num_frames 按 16fps 换算,
     * 且 Wan 家族要求 4n+1(端点默认 81 = 5s×16+1;16×N+1 恒满足)。
     * resolution(480p|580p|720p)与 t2v 的 aspect_ratio 是真字段,照发。
     */
    match: /^fal-ai\/wan\/v2\.2-a14b\/(image|text)-to-video$/,
    build: (req) => {
      const out: Payload = {
        prompt: req.prompt,
        num_frames: Math.round(req.durationSeconds ?? 5) * 16 + 1,
      };
      put(out, 'image_url', req.imageUrl, str);
      put(out, 'resolution', req.resolution, str);
      put(out, 'aspect_ratio', req.aspectRatio, str);
      return out;
    },
  },
  {
    // Lip-Sync(白牌条)—— required: video_url, audio_url
    match: /^fal-ai\/sync-lipsync\/v3$/,
    build: (req, tp) => {
      const out: Payload = {
        video_url: req.videoUrl,
        audio_url: req.audioUrl,
      };
      put(out, 'sync_mode', tp.syncMode, str);
      return out;
    },
  },
  {
    /*
     * Lip-Sync(aurora 条,0048)—— required: audio_url + image_url。
     * Quality(Fast|Pro)的真身是 resolution:'480p'($0.07/s)/'720p'
     * ($0.14/s)—— 计价随 videoMode 走 pro 影子条(见迁移 0048 头注),
     * 这里把同一个开关翻成端点键,两边永远一致。schema 无 seed → ownsSeed。
     */
    match: /^fal-ai\/creatify\/aurora$/,
    ownsSeed: true,
    build: (req, tp) => {
      const out: Payload = {
        image_url: req.imageUrl,
        audio_url: req.audioUrl,
        resolution: tp.videoMode === 'pro' ? '720p' : '480p',
      };
      put(out, 'prompt', req.prompt, str);
      return out;
    },
  },
  {
    // Lip-Sync(kling-avatar 条,0048;0071 补 pro 端点 —— Mode 卡的
    // —— required: audio_url + image_url;prompt 端点默认 '.',用户没写
    // 不落键。schema 无 seed → ownsSeed。
    match: /^fal-ai\/kling-video\/ai-avatar\/v2\/(standard|pro)$/,
    ownsSeed: true,
    build: (req) => {
      const out: Payload = {
        image_url: req.imageUrl,
        audio_url: req.audioUrl,
      };
      put(out, 'prompt', req.prompt, str);
      return out;
    },
  },
  {
    // Lip-Sync(kling-lipsync-v1 条,0048)—— required: audio_url(2-60s
    // ≤5MB)+ video_url(mp4/mov ≤100MB 2-10s)。schema 无 seed → ownsSeed。
    match: /^fal-ai\/kling-video\/lipsync\/audio-to-video$/,
    ownsSeed: true,
    build: (req) => ({
      video_url: req.videoUrl,
      audio_url: req.audioUrl,
    }),
  },
  {
    /*
     * Lip-Sync(omnihuman 条,0048)—— required: image_url + audio_url。
     * Mode(Fast|Pro)的真身是 turbo_mode(快省 vs 质量,fal 不改价,
     * 端点缺省 false = Pro)。
     *
     * 端点默认 1080p):1080p 档端点只收 <30s 音频、720p 档到 60s,音频
     * 时长闸随这张卡收窄(workbench 的 audioConstraints.maxByResolution)
     * —— 此前这里恒发 720p 换「面上写 60s 是真话」,现在真话由前端时长闸
     * 保证,档位交还给用户。schema 无 seed → ownsSeed。
     */
    match: /^fal-ai\/bytedance\/omnihuman\/v1\.5$/,
    ownsSeed: true,
    build: (req, tp) => {
      const out: Payload = {
        image_url: req.imageUrl,
        audio_url: req.audioUrl,
        /*
         * 兜底 720p 而不是端点默认 1080p:UI 恒显式送卡值(默认 1080p),
         * 走到兜底的只有**不带 resolution 的旧单/API 直打** —— 那批输入
         * 没经过前端时长闸,720p 是收 60s 音频的那一档,1080p 兜底会让
         * 30–60s 的旧单直接 422 而钱已扣。
         */
        resolution: str(req.resolution) ? req.resolution : '720p',
      };
      put(out, 'turbo_mode', tp.turboMode, bool);
      put(out, 'prompt', req.prompt, str);
      return out;
    },
  },
  {
    // Upscale Video —— required: video_url
    match: /^fal-ai\/flashvsr\/upscale\/video$/,
    build: (req, tp) => {
      const out: Payload = { video_url: req.videoUrl };
      put(out, 'upscale_factor', tp.upscaleFactor, num);
      put(out, 'output_quality', tp.outputQuality, str);
      /*
       * preserve_audio 端点默认 **false**(OpenAPI 实证),而产品语义是
       * 跟着走。此前这里走 put() 的「未定义就不发」,而 keepAudio 没有任何
       * UI 会写 → 键从不下发 → 用户花 195 分换回一段**无声**视频
       * (2026-09-01 批④修)。显式布尔仍尊重(将来若上开关)。
       */
      out.preserve_audio =
        typeof tp.keepAudio === 'boolean' ? tp.keepAudio : true;
      return out;
    },
  },
  {
    /*
     * Upscale Video(0104,LQW-45)—— BytePlus vCube(fal 端点自述即 BytePlus VOD)。
     * required: video_url。只发四个键:
     *   target_resolution  1080p | 2k | 4k(提交体一等字段 resolution 原样);
     *   target_fps         30 | 60(toolParams.frameRate;120 owner 未批);
     *   enhancement_tier   videoMode === 'pro' → 'pro',否则 'standard'
     *                      (videoMode 已在表单层按 canonical 钉死,见 buildUpscaleForms)。
     * 缺失 / 非法时与内核 fail-closed 同向:内核按该条最贵档(4k@60fps)收,这里就按同一档
     * 出 —— 不落到端点默认的 1080p / 30fps(那是拿最贵档的钱换最便宜档的货)。
     * 不发 scale_ratio(设了会盖掉 target_resolution)、fidelity、bit_depth、
     * enhancement_preset。端点没有音轨开关,原声去留以实测为准。schema 无 seed → ownsSeed。
     */
    match: /^fal-ai\/bytedance-upscaler\/upscale\/video$/,
    ownsSeed: true,
    build: (req, tp) => ({
      video_url: req.videoUrl,
      target_resolution:
        str(req.resolution) && VCUBE_TARGET_RESOLUTIONS.has(req.resolution)
          ? req.resolution
          : '4k',
      target_fps:
        num(tp.frameRate) && VCUBE_TARGET_FPS.has(tp.frameRate)
          ? tp.frameRate
          : 60,
      enhancement_tier: tp.videoMode === 'pro' ? 'pro' : 'standard',
    }),
  },
  {
    /*
     * Replace Character—— Wan 2.2 Animate 的
     * **replace** 档:把源视频里的主角换成 image_url 的人,背景 / 机位 / 构图 /
     * `fal-ai/wan-motion`(= animate/move,拿源片动作驱动整张图)是同一家族的
     * 另一档,两者的差别就是这一面此前接错 dreamactor 时「货不对」的根。
     * required: video_url, image_url;`resolution` 枚举 480p|580p|720p,端点
     * 默认 480p —— 我们面上只上 720p 一档(0088 价按 720p 定),请求没带或带了
     * 端点没有的档(1080p)都落 720p,不让端点默认档把用户花 720p 的钱换成 480p
     * 的货。schema 无 prompt(面上的提示词框此批仍是装饰,不落键)。
     */
    match: /^fal-ai\/wan\/v2\.2-14b\/animate\/replace$/,
    build: (req) => {
      const out: Payload = {
        video_url: req.videoUrl,
        image_url: req.imageUrl,
        resolution:
          str(req.resolution) && WAN_ANIMATE_RESOLUTIONS.has(req.resolution)
            ? req.resolution
            : '720p',
      };
      return out;
    },
  },
  {
    /*
     * Motion Sync(dreamactor 条;0032 曾兼任 Replace Character,0088 起那一面
     * 换成 wan animate/replace,这条只剩 motion)——
     * required: image_url(角色), video_url(动作模板)。
     * trim_first_second:输出开头有 1s 过渡,默认裁掉(端点默认 true);
     * Motion Sync 面的 Trim Transition 开关落这里,用户没动就不落键。
     * schema 无 prompt —— 这一面不摆提示词框(不留骗人的键)。
     */
    match: /^fal-ai\/bytedance\/dreamactor\/v2$/,
    build: (req, tp) => {
      const out: Payload = {
        // 端点 image_url ≤4.9MB(见 boundedImageUrl 头注),大图先过边缘变换。
        image_url: boundedImageUrl(req.imageUrl),
        video_url: req.videoUrl,
      };
      put(out, 'trim_first_second', tp.trimTransition, bool);
      return out;
    },
  },
  {
    /*
     * Reference Video —— required: prompt(2026-08-18,OpenAPI 实证)。
     * 参考图数组是 `reference_image_urls`(每张 ≤20MB);duration 端点枚举
     * 2..10,越界夹回而不是送一个必被拒的值(那一单用户已经付过钱了)。
     */
    match: /^fal-ai\/wan\/v2\.7\/reference-to-video$/,
    build: (req, tp) => {
      const out: Payload = { prompt: req.prompt };
      const refs = Array.isArray(tp.referenceImageUrls)
        ? tp.referenceImageUrls.filter(str)
        : [];
      if (refs.length > 0) out.reference_image_urls = refs;
      // 视频参考(2026-08-18):端点的另一个数组,多主体的外观+动作参考。
      const videoRefs = Array.isArray(tp.referenceVideoUrls)
        ? tp.referenceVideoUrls.filter(str)
        : [];
      if (videoRefs.length > 0) out.reference_video_urls = videoRefs;
      put(out, 'aspect_ratio', req.aspectRatio, str);
      if (typeof req.durationSeconds === 'number') {
        out.duration = Math.min(
          10,
          Math.max(2, Math.round(req.durationSeconds))
        );
      }
      put(out, 'resolution', req.resolution, str);
      return out;
    },
  },
  {
    // Extend Video —— required: prompt, video_url;duration 是整数秒
    match: /^xai\/grok-imagine-video\/extend-video$/,
    build: (req) => {
      const out: Payload = {
        /*
         * 与其把按钮闸死让 optional 变假话,不如给一个中性续拍指令兜底:
         * 用户不写时的语义本来就是「自然地继续」。
         */
        prompt: str(req.prompt) ? req.prompt : 'Continue the video naturally.',
        video_url: req.videoUrl,
      };
      put(out, 'duration', req.durationSeconds, num);
      return out;
    },
  },
  {
    /*
     * Extend Video · FLUX 3 Video(0102,LQW-61)—— required: prompt, video_url(MP4、
     * < 50 MB、< 15 s);duration 是整数枚举 auto|5..20,**不发 auto**(按秒计费要确定
     * 秒数:没给 / 越界夹回 5..20;表单层已闸成必填档内);resolution 720p|1080p
     * (端点参数,不换端点;没给按 1080p 发 —— 内核没档按最贵的 1080p 收,货价同档);
     * aspect_ratio 端点枚举内才发;generate_audio 布尔(端点默认 true)。schema 无 seed。
     */
    match: /^blackforestlabs\/flux-3\/extend-video$/,
    ownsSeed: true,
    build: (req) => {
      const out: Payload = {
        prompt: req.prompt,
        video_url: req.videoUrl,
      };
      const seconds =
        num(req.durationSeconds) && Number.isFinite(req.durationSeconds)
          ? Math.round(req.durationSeconds)
          : 5;
      out.duration = Math.min(20, Math.max(5, seconds));
      const resolution = str(req.resolution)
        ? req.resolution.trim().toLowerCase()
        : '';
      out.resolution = resolution === '720p' ? '720p' : '1080p';
      if (
        str(req.aspectRatio) &&
        ['auto', '21:9', '2:1', '16:9', '4:3', '1:1', '3:4', '9:16'].includes(
          req.aspectRatio
        )
      ) {
        out.aspect_ratio = req.aspectRatio;
      }
      put(out, 'generate_audio', req.generateAudio, bool);
      return out;
    },
  },
  {
    /*
     * Extend Video · LTX 2.3(0102,LQW-61)—— required: video_url;duration 2..20
     * (number,默认 5;面上 2 / 4 / 6 / 8 / 10);mode end|start(面上 Direction 卡,
     * toolParams.extendMode,缺省 end);prompt 可选,空串不发;context 走端点缺省。
     * 无 resolution / aspect_ratio / generate_audio / seed 字段。
     */
    match: /^fal-ai\/ltx-2\.3\/extend-video$/,
    ownsSeed: true,
    build: (req, tp) => {
      const out: Payload = { video_url: req.videoUrl };
      const seconds =
        num(req.durationSeconds) && Number.isFinite(req.durationSeconds)
          ? req.durationSeconds
          : 5;
      out.duration = Math.min(20, Math.max(2, Math.round(seconds)));
      out.mode = tp.extendMode === 'start' ? 'start' : 'end';
      put(out, 'prompt', req.prompt, str);
      return out;
    },
  },
  {
    // Add Sound Effect —— required: video_url。⚠️ 提示词键是 `text_prompt`,
    // 不是 `prompt`(送 prompt 会当未知字段)。输出仍是视频。
    match: /^mirelo-ai\/sfx1\.6\/video-to-video$/,
    build: (req) => {
      const out: Payload = { video_url: req.videoUrl };
      put(out, 'text_prompt', req.prompt, str);
      put(out, 'duration', req.durationSeconds, num);
      return out;
    },
  },
  {
    // Restyle Video —— required: prompt, video_url;resolution 枚举只有 720p
    match: /^decart\/lucy-restyle$/,
    build: (req) => ({ prompt: req.prompt, video_url: req.videoUrl }),
  },
  {
    /*
     * Dub Video(0099,LQW-110)—— HeyGen v2 video translate 的 speed / precision 两档,
     * 输入同形。required: video_url, output_language(端点 178 项枚举原文,一次一种);
     * translate_audio_only = 只换音轨不动脸(面上 Lip Sync Off);enable_dynamic_duration
     * 端点默认 true(成片时长随译文伸缩)—— HeyGen 按输出秒收费,钉 false 成片时长 =
     * 源片时长,成本才与我们按源片秒数的计价对得上。面上没有的参数(enable_caption /
     * srt_url / srt_role / brand_glossary_id / speaker_num)不下发。schema 无 seed。
     */
    match: /^fal-ai\/heygen\/v2\/translate\/(speed|precision)$/,
    ownsSeed: true,
    build: (req, tp) => {
      const code = tp.targetLanguage;
      const outputLanguage =
        typeof code === 'string' && Object.hasOwn(HEYGEN_OUTPUT_LANGUAGE, code)
          ? HEYGEN_OUTPUT_LANGUAGE[code as DubLanguageCode]
          : undefined;
      if (!outputLanguage) {
        throw new ProviderError(
          'invalid',
          `unsupported dub target language: ${String(code)}`
        );
      }
      return {
        video_url: req.videoUrl,
        output_language: outputLanguage,
        translate_audio_only: tp.lipSync === false,
        enable_dynamic_duration: false,
      };
    },
  },
];

const dialectFor = (providerModelId: string) =>
  DIALECTS.find((entry) => entry.match.test(providerModelId));

/**
 * Create Pano(0045 起走异步车道)—— `fal-ai/hunyuan_world`:
 * required 是 prompt + image_url(单数),没有纯文本形。
 *
 * Describe 路径(用户只给一句话)在派发步内补链:先跑一张 z-image/turbo
 * 之内),再把它的 CDN URL 交给 pano 端点排队 —— pano 本体的分钟级等待
 * 计价节点(✦50),拆两单会让用户为一次 Preview 付两次钱。
 */
async function createPanoAsync(
  request: AsyncDispatchRequest,
  opts: ProviderOpts
): Promise<AsyncJobSnapshot> {
  let imageUrl = request.imageUrl;
  if (!imageUrl) {
    const base = await falSubmit(
      'fal-ai/z-image/turbo',
      { prompt: request.prompt, image_size: 'landscape_16_9' },
      opts
    );
    const deadline = Date.now() + 90_000;
    for (;;) {
      const status = await falStatus(base.statusUrl, opts);
      if (status === 'completed') break;
      if (status === 'failed') {
        throw new ProviderError('invalid', 'pano base image generation failed');
      }
      if (Date.now() >= deadline) {
        throw new ProviderError(
          'transient',
          'pano base image still running after 90s'
        );
      }
      await new Promise((resolve) => setTimeout(resolve, 2_000));
    }
    const baseResult = await falResult(
      base.responseUrl,
      opts,
      videoResultSchema
    );
    const first = Array.isArray(baseResult.image)
      ? baseResult.image[0]
      : baseResult.image;
    imageUrl = first?.url ?? baseResult.images?.[0]?.url;
    if (!imageUrl) {
      throw new ProviderError('invalid', 'pano base image result was empty');
    }
  }

  const ticket = await falSubmit(
    'fal-ai/hunyuan_world',
    {
      prompt: request.prompt?.trim()
        ? request.prompt
        : 'Extend this scene into a full seamless 360 degree panorama, keeping the style and lighting consistent.',
      image_url: imageUrl,
    },
    opts
  );
  const appRoot =
    appRootFromStatusUrl(ticket.statusUrl) ?? 'fal-ai/hunyuan_world';
  return {
    providerTaskId: encodeTaskId(appRoot, ticket.requestId),
    status: 'pending',
    unsignedUrls: [],
    costUsd: null,
    errorMessage: null,
  };
}

/**
 * Kling 3.0 Omni(fal `o3`)的分辨率档 → 端点档:720p = standard、1080p = pro、
 * 4k = 4k。只对路由表登记的 `o3/standard/*` 生效;其它端点返回 null(= 不换端点,
 * resolution 照发)。没给档 / 不认识的档按 standard 发 —— 内核计价那边对不认识的
 * 档是 fail-closed 最贵,这里发最便宜的货不会亏。
 */
function klingOmniTier(
  providerModelId: string,
  resolution: string | undefined
): 'standard' | 'pro' | '4k' | null {
  if (!/^fal-ai\/kling-video\/o3\/standard\//.test(providerModelId)) {
    return null;
  }
  const tier = resolution?.trim().toLowerCase();
  if (tier === '4k' || tier === '2160p') return '4k';
  if (tier === '1080p') return 'pro';
  return 'standard';
}

/**
 * Kling O1 Edit(Edit Video,0090)的分辨率档 → 端点:路由表登记的是
 * `o1/video-to-video/edit`(pro,1080p);请求里 resolution = 720p 时换到
 * resolution 字段(方言 build 本来就不下发它)。Replace Character 复用同一条
 * 路由但面上不摆档、提交体不带 resolution —— 按 pro 发,与 0089 价一致。
 * 没给档 / 不认识的档按 pro 发(内核对不认识的档 fail-closed 按最贵收,货与价同档)。
 */
export function klingO1EditEndpoint(
  providerModelId: string,
  resolution: string | undefined
): string {
  if (providerModelId !== 'fal-ai/kling-video/o1/video-to-video/edit') {
    return providerModelId;
  }
  return resolution?.trim().toLowerCase() === '720p'
    ? 'fal-ai/kling-video/o1/standard/video-to-video/edit'
    : providerModelId;
}

/**
 * Kling 3.0 Omni Edit(Edit Video,LQW-37)的分辨率档 → 端点:路由表登记的是
 * `o3/standard/video-to-video/edit`(720p);请求里 resolution = 720p 时照发,
 * 其余(1080p / 没给档 / 不认识的档)换到 `o3/pro/video-to-video/edit` ——
 * 内核对没档 / 不认识的档 fail-closed 按最贵那行(1080p)收,货与价同档,与
 * resolution 字段。4k 端点不登记(没有价行)。
 */
export function klingOmniEditEndpoint(
  providerModelId: string,
  resolution: string | undefined
): string {
  if (
    providerModelId !== 'fal-ai/kling-video/o3/standard/video-to-video/edit'
  ) {
    return providerModelId;
  }
  return resolution?.trim().toLowerCase() === '720p'
    ? providerModelId
    : 'fal-ai/kling-video/o3/pro/video-to-video/edit';
}

export const falVideos: AsyncProviderAdapter = {
  slug: 'fal',
  webhookCapable: false,

  async create(
    request: AsyncDispatchRequest,
    opts: ProviderOpts
  ): Promise<AsyncJobSnapshot> {
    // Create Pano 的底图前置链(见 createPanoAsync 头注),不进方言表。
    if (request.providerModelId === 'fal-ai/hunyuan_world') {
      return createPanoAsync(request, opts);
    }
    const dialect = dialectFor(request.providerModelId);
    if (dialect) {
      const payload = dialect.build(request, request.toolParams ?? {});
      // seed 是**视频**那批端点里少数几个共有的可选键;有就带上,没有不造。
      // 音频那批一律 ownsSeed(五个端点里三个根本没有 seed,补了就是 422),
      // 由方言自己决定落不落 —— 见 fal/audio.ts 头注。
      if (!dialect.ownsSeed) put(payload, 'seed', request.seed, num);
      // 档 → 端点(Kling O1 Edit 的 720p 换 standard 端点,0090;
      // Kling 3.0 Omni Edit 的 1080p 换 pro 端点,LQW-37)。
      const dialectEndpoint = klingOmniEditEndpoint(
        klingO1EditEndpoint(request.providerModelId, request.resolution),
        request.resolution
      );
      const ticketByDialect = await falSubmit(dialectEndpoint, payload, opts);
      const appRootByDialect =
        appRootFromStatusUrl(ticketByDialect.statusUrl) ??
        dialectEndpoint.split('/').slice(0, 2).join('/');
      return {
        providerTaskId: encodeTaskId(
          appRootByDialect,
          ticketByDialect.requestId
        ),
        status: 'pending',
        unsignedUrls: [],
        costUsd: null,
        errorMessage: null,
      };
    }

    // 尾帧在场:按端点方言定目标端点与首/尾帧键;没有任何尾帧形的端点当场拒绝。
    const frames = request.endImageUrl
      ? endFrameShape(request.providerModelId)
      : undefined;
    if (request.endImageUrl && !frames) {
      throw new ProviderError(
        'invalid',
        `${request.providerModelId} has no end-frame input; remove the end frame or pick a model that supports Start/End.`
      );
    }
    if (request.endImageUrl && !request.imageUrl) {
      throw new ProviderError(
        'invalid',
        'An end frame requires a start frame.'
      );
    }
    /*
     * Kling 3.0 Omni 的分辨率档 = 端点档:路由表里登记的是
     * o3/standard,请求里的 resolution 按 720p→standard / 1080p→pro / 4k→4k 换
     * 端点提交;o3 三条端点入参同形且都没有 resolution 字段,所以换完端点就把
     * resolution 从载荷里剥掉(送了是 422)。价在 model_price 按档 + 音轨分
     * (0082),这里只管把货发对。
     */
    const klingTier = klingOmniTier(
      request.providerModelId,
      request.resolution
    );
    const tieredModelId =
      klingTier && klingTier !== 'standard'
        ? request.providerModelId.replace('/o3/standard/', `/o3/${klingTier}/`)
        : request.providerModelId;
    const submitEndpoint = frames?.endpoint
      ? frames.endpoint.replace(request.providerModelId, tieredModelId)
      : tieredModelId;
    /*
     * o3 / v3 端点收 `multi_prompt: [{prompt, duration:"N"}]`(秒数是字符串枚举
     * 1..15)+ `shot_type: 'customize'`,且**prompt 与 multi_prompt 二选一** ——
     * 送了 multi_prompt 就把顶层 prompt 剥掉。只开了开关没给分镜(老草稿 /
     * 直打 API)沿用 'intelligent'(模型自己分镜)。
     */
    const multiPrompt = Array.isArray(request.toolParams?.multiPrompt)
      ? (request.toolParams!.multiPrompt as unknown[])
          .map((item) =>
            item && typeof item === 'object'
              ? (item as Record<string, unknown>)
              : {}
          )
          .filter((item) => str(item.prompt))
          .map((item) => ({
            prompt: item.prompt as string,
            duration: String(
              Math.max(
                1,
                Math.min(15, Math.round(Number(item.duration) || 5))
              )
            ),
          }))
      : [];
    const klingMultiShot = /^fal-ai\/kling-video\/(o3|v3)\//.test(
      request.providerModelId
    );
    const payload: Payload = {
      ...(klingMultiShot && multiPrompt.length > 0
        ? {}
        : { prompt: request.prompt }),
        // duration 按端点方言翻译(见 durationFor):字符串枚举 vs 整数,
        // 送错类型是 422 终态失败,而那一单用户已经付过钱了。
        ...(request.durationSeconds
          ? {
              duration: durationFor(
                request.providerModelId,
                request.durationSeconds
              ),
            }
          : {}),
        // kling o3 的档已换成端点(klingTier),载荷里不能再有 resolution。
        ...(request.resolution && klingTier === null
          ? { resolution: request.resolution }
          : {}),
        /*
         * aspect_ratio(2026-08-18 Text to Video 通电):只有 t2v 表单会带
         * (create-video 的 Output 浮层),且服务端已按各模型的枚举夹过
         * (video-forms 的 t2vAspectRatios)。i2v 表单显式剥掉了这个键 ——
         * wan 的 i2v 端点没有该字段,送了是 422 终态失败。
         */
        ...(request.aspectRatio ? { aspect_ratio: request.aspectRatio } : {}),
        /*
         * MiniMax H3 家族的 `prompt_expansion_mode`(0083):h3-max / h3-max-turbo
         * 的 OpenAPI 把它标成 required(默认 balanced),h3 可选同默认 —— 三条
         */
        ...(/^minimax\/h3(?:-max(?:-turbo)?)?\//.test(request.providerModelId)
          ? { prompt_expansion_mode: 'balanced' }
          : {}),
        // 音轨开关的键名方言(0046 批 OpenAPI 实证;wan-3.0 为 0054 批):
        // vidu 与 alibaba/wan-3.0* 叫 `audio`,pixverse c1/v6 叫
        // `generate_audio_switch`,其余是 `generate_audio`。
        // 没有开关字段的模型 decor.audio=false,表单根本不带这个值。
        ...(request.generateAudio === undefined
          ? {}
          : /^fal-ai\/vidu\//.test(request.providerModelId) ||
              /^alibaba\/wan-3\.0/.test(request.providerModelId)
            ? { audio: request.generateAudio }
            : /^fal-ai\/pixverse\/(c1|v6)\//.test(request.providerModelId)
              ? { generate_audio_switch: request.generateAudio }
              : { generate_audio: request.generateAudio }),
        ...(request.seed === undefined ? {} : { seed: request.seed }),
        // 输入图键名是端点方言(unknown fields → 422,见上):qwen 编辑
        // 家族吃 image_urls 数组;kling v3 / v2.6 / o1 三代与 alibaba/wan-3.0*
        // 吃 `start_image_url`(o3 又回到 image_url,0046/0054 批 OpenAPI
        // 实证);其余(i2v 等)吃 image_url 单值。方言归 fal 适配器内部,
        // 不是 lane 分支;W5 编辑批量上架时抽方言表。
        ...(request.imageUrl
          ? frames
            ? {
                [frames.firstKey]: request.imageUrl,
                [frames.lastKey]: request.endImageUrl,
              }
            : /^fal-ai\/qwen-image-edit/.test(request.providerModelId)
              ? { image_urls: [request.imageUrl] }
              : { [startImageKey(request.providerModelId)]: request.imageUrl }
          : {}),
        /*
         * 通电)。端点侧是 `shot_type`:`customize`(默认,一镜到底)vs
         * `intelligent`(模型自己分镜)—— o3/v3 两代 OpenAPI 实证有这一位,
         * 其余端点没有,所以按端点名闸住。关着 = 不下发(端点默认就是关)。
         */
        ...(klingMultiShot && multiPrompt.length > 0
          ? { multi_prompt: multiPrompt, shot_type: 'customize' }
          : request.toolParams?.multiShot === true && klingMultiShot
            ? { shot_type: 'intelligent' }
            : {}),
        /*
         * `enable_prompt_expansion` 默认 true,所以只有**关掉**时才下发 ——
         * 送一个与默认同值的键没有意义,少一个键少一次方言漂移的机会。
         */
        ...(request.toolParams?.promptExpansion === false &&
        /^(fal-ai\/wan\/v2\.7|fal-ai\/wan-25-preview|wan\/v2\.6)\//.test(
          request.providerModelId
        )
          ? { enable_prompt_expansion: false }
          : {}),
    };
    const ticket = await falSubmit(submitEndpoint, payload, opts);
    const appRoot =
      appRootFromStatusUrl(ticket.statusUrl) ??
      submitEndpoint.split('/').slice(0, 2).join('/');
    return {
      providerTaskId: encodeTaskId(appRoot, ticket.requestId),
      status: 'pending',
      unsignedUrls: [],
      costUsd: null,
      errorMessage: null,
    };
  },

  async get(
    providerTaskId: string,
    opts: ProviderOpts
  ): Promise<AsyncJobSnapshot> {
    const { appRoot, requestId } = decodeTaskId(providerTaskId);
    const status = await falStatus(statusUrlFor(appRoot, requestId), opts);
    if (status === 'queued' || status === 'running') {
      return {
        providerTaskId,
        status: status === 'queued' ? 'pending' : 'in_progress',
        unsignedUrls: [],
        costUsd: null,
        errorMessage: null,
      };
    }
    if (status === 'failed') {
      /*
       * 把供应商说的话带回来。写死一句「non-completed terminal status」时,
       * 每一条 PROVIDER_FAILED 都只能靠重读 OpenAPI 猜是哪个参数不对
       * (2026-08-17 那轮猜了三条)。多一次 GET 换一行可定位的错误,值。
       */
      const detail = await falFailureDetail(
        responseUrlFor(appRoot, requestId),
        opts
      );
      return {
        providerTaskId,
        status: 'failed',
        unsignedUrls: [],
        costUsd: null,
        errorMessage: detail ?? 'fal reported a non-completed terminal status',
      };
    }
    try {
      const result = await falResult(
        responseUrlFor(appRoot, requestId),
        opts,
        videoResultSchema
      );
      /*
       * Whisper(0109)是纯 JSON 产物:没有任何媒体 URL,走不到下面那条
       * 「摊平 video/audio」的链。词级 chunks 归一化成毫秒词数组进
       * responseMeta.transcript(读面 models/director-transcribe 消费),
       * 同时把词级归组成的 cue 合成 SRT、编成 data:text/plain;base64 放
       * unsignedUrls[0] —— executor 的落库链只下载 unsignedUrls[0],这条
       * 口子让它照常落一个可下载的 .srt 资产(undici 认 data: URL,回归钉在
       * tests/lib/subtitles.test.ts)。零产物判失败,与下面 URLs 为空的
       * 语义同款。
       */
      if (/^fal-ai\/whisper$/.test(appRoot)) {
        const words = normalizeWords(
          (result.chunks ?? []).map((chunk) => ({
            startMs: (chunk.timestamp?.[0] ?? 0) * 1000,
            endMs: (chunk.timestamp?.[1] ?? 0) * 1000,
            text: chunk.text,
          }))
        );
        const cues = cuesFromWords(words);
        const text = result.text ?? '';
        if (cues.length === 0 && text.trim().length === 0) {
          return {
            providerTaskId,
            status: 'failed',
            unsignedUrls: [],
            costUsd: null,
            errorMessage: 'fal result contained no transcript',
          };
        }
        return {
          providerTaskId,
          status: 'completed',
          unsignedUrls: [srtTextToDataUrl(formatSrt(cues))],
          costUsd: null, // no in-band cost on fal
          errorMessage: null,
          responseMeta: {
            transcript: {
              text,
              language: result.inferred_languages?.[0] ?? null,
              words,
            },
          },
        };
      }
      // `video` / `audio` / `audio_file` 三种形态都要摊平(见 videoResultSchema 头注)。
      const flatten = (
        value: typeof result.video | typeof result.audio
      ): { url: string }[] =>
        Array.isArray(value) ? value : value ? [value] : [];
      const urls = [
        ...flatten(result.video).map((file) => file.url),
        ...(result.videos?.map((v) => v.url) ?? []),
        ...flatten(result.audio).map((file) => file.url),
        ...flatten(result.audio_file).map((file) => file.url),
        ...flatten(result.world_file).map((file) => file.url),
        ...flatten(result.image).map((file) => file.url),
        ...(result.images?.map((file) => file.url) ?? []),
      ];
      if (urls.length === 0) {
        return {
          providerTaskId,
          status: 'failed',
          unsignedUrls: [],
          costUsd: null,
          /*
           * 音频面最可能落到这里的是 Voice Clone:不带试听台词时端点只建
           * 音色、`audio` 回 null,于是「供应商成功、我们无产物」。表单层
           * 已强制要一句试听词(audio-forms.ts),这条留作兜底并说清是哪种。
           */
          errorMessage: 'fal result contained no video or audio output',
        };
      }
      return {
        providerTaskId,
        status: 'completed',
        unsignedUrls: urls,
        costUsd: null, // no in-band cost on fal
        errorMessage: null,
        // 音色 id 随快照带回:executor 据它写 user_voice(0042),同时被
        // responseSnapshot 原样留档。没有就整键不给,老端点零变化。
        ...(result.custom_voice_id
          ? { responseMeta: { customVoiceId: result.custom_voice_id } }
          : {}),
      };
    } catch (error) {
      if (error instanceof ProviderError && error.kind !== 'transient') {
        return {
          providerTaskId,
          status: 'failed',
          unsignedUrls: [],
          costUsd: null,
          errorMessage: error.message.slice(0, 300),
        };
      }
      throw error;
    }
  },

  async downloadContent(
    snapshot: AsyncJobSnapshot,
    _opts: ProviderOpts & { index?: number }
  ): Promise<Response> {
    const url = snapshot.unsignedUrls[_opts.index ?? 0];
    if (!url)
      throw new ProviderError('invalid', 'no fal video url to download');
    const response = await fetch(url); // public CDN — no auth header
    if (!response.ok || !response.body) {
      await falThrowHttpError(response, 'content');
    }
    return response;
  },
};
