/**
 * 可灵方言层:providerModelId 语法 + 各端点请求体构造(方言全部集中在
 * 这一层,契约字段是中性语义名 —— provider.ts 头注纪律)。
 *
 * providerModelId 语法(路由表 model_provider_route.provider_model_id 原值):
 *   经典族  `v1/<path>[#<model_name>][@<mode>]`
 *     例:`v1/videos/text2video#kling-v2-6@pro`、`v1/videos/lip-sync`、
 *         `v1/videos/avatar/image2video@pro`、`v1/images/generations#kling-v3`
 *   新版族  `<capability>/<model>[#<resolution 钉档>]`
 *     例:`text-to-video/kling-3.0`、`omni-video/kling-3.0-omni`、
 *         `motion-control/kling-3.0#720p`
 *   `#` 后缀两族含义不同:经典族是 model_name(官方端点靠它选模型代次),
 *   新版族路径已含模型,后缀只用于 motion-control 的 std/pro 价档 →
 *   settings.resolution 720p/1080p(官方定价页:3.0 动作控制 720P ¥0.9/s、
 *   1080P ¥1.2/s,2026-10-16 取证 klingai.com/document-api/pricing/base/video)。
 *
 * 字段取证状态:
 *   已取证(官方文档页面直读,2026-10-16):
 *   - v1 text2video/image2video(model_name 枚举含 kling-v2-5-turbo /
 *     kling-v2-6,duration "5"|"10" 字符串,mode std|pro,sound on|off 仅
 *     V2.6+,aspect_ratio 16:9|9:16|1:1,callback_url)
 *   - v1 lip-sync(input.video_url|video_id 二选一、input.mode
 *     text2video|audio2video、audio_type url|file、audio_url 2-60s ≤5MB)
 *   - v1 avatar/image2video(image + audio_id|sound_file 二选一、prompt、
 *     mode std|pro;音频 2-300s ≤5MB)
 *   - v1 images/generations(model_name kling-v2-1|kling-v3、resolution
 *     1k|2k、n 1..9、aspect_ratio 七档、图生图时不支持 negative_prompt)
 *   - v2 text-to-video/image-to-video/motion-control(contents/settings/
 *     options 三段式;settings.resolution 720p|1080p|4k、duration 整数
 *     3-15、audio native|off(动作控制是 original|off)、multi_shot)
 *   TODO(未核实) —— 官方页面未取到、凭 fal OpenAPI 镜像或推断、上线前必须
 *   以真实密钥实测复核的字段,均在各分支就地标注。
 */
import {
  ProviderError,
  type AsyncDispatchRequest,
} from '@/platform/kernel/provider';

export interface KlingEndpoint {
  family: 'v1' | 'v2';
  /** API 路径(不带前导 '/'),创建与经典族查询共用。 */
  path: string;
  /** 经典族 model_name(kling-v2-6 / kling-v2-5-turbo / kling-v3 …)。 */
  modelName?: string;
  /** 经典族 mode 档(默认 std)。 */
  mode?: 'std' | 'pro';
  /** 新版族 motion-control 的 resolution 钉档(价档载体)。 */
  resolutionPin?: '720p' | '1080p';
}

const V2_PATHS = new Set([
  'text-to-video/kling-3.0',
  'text-to-video/kling-3.0-turbo',
  'image-to-video/kling-3.0',
  'image-to-video/kling-3.0-turbo',
  'omni-video/kling-3.0-omni',
  'motion-control/kling-3.0',
]);

const V1_PATHS = new Set([
  'v1/videos/text2video',
  'v1/videos/image2video',
  'v1/videos/motion-control',
  'v1/videos/lip-sync',
  'v1/videos/avatar/image2video',
  'v1/images/generations',
]);

export function parseKlingModelId(providerModelId: string): KlingEndpoint {
  // 分段:path[#suffix][@mode] —— 路径本身不含 '#'/'@',先剥 '@mode' 再剥
  // '#suffix'(avatar 这类无 model_name 的端点只有 '@mode')。
  let rest = providerModelId;
  let mode: 'std' | 'pro' | undefined;
  const at = rest.lastIndexOf('@');
  if (at !== -1) {
    const rawMode = rest.slice(at + 1);
    if (rawMode !== 'std' && rawMode !== 'pro') {
      throw new ProviderError(
        'invalid',
        `kling: bad mode in providerModelId ${providerModelId}`
      );
    }
    mode = rawMode;
    rest = rest.slice(0, at);
  }
  let suffix = '';
  const hash = rest.indexOf('#');
  if (hash !== -1) {
    suffix = rest.slice(hash + 1);
    rest = rest.slice(0, hash);
  }
  const path = rest;

  if (V1_PATHS.has(path)) {
    return { family: 'v1', path, modelName: suffix || undefined, mode };
  }
  if (V2_PATHS.has(path)) {
    if (mode !== undefined) {
      throw new ProviderError(
        'invalid',
        `kling: v2 endpoint takes no @mode ${providerModelId}`
      );
    }
    const resolutionPin =
      suffix === ''
        ? undefined
        : suffix === '720p' || suffix === '1080p'
          ? suffix
          : (() => {
              throw new ProviderError(
                'invalid',
                `kling: bad resolution pin in providerModelId ${providerModelId}`
              );
            })();
    return { family: 'v2', path, resolutionPin };
  }
  throw new ProviderError(
    'invalid',
    `kling: unknown providerModelId ${providerModelId}`
  );
}

// ---------------------------------------------------------------------------
// 参数翻译小件
// ---------------------------------------------------------------------------

/** 经典族视频 duration 是字符串枚举 "5"|"10";缺省不送(端点默认 5)。 */
function v1Duration(seconds: number | undefined): '5' | '10' | undefined {
  if (seconds === undefined) return undefined;
  return seconds > 5 ? '10' : '5';
}

/** 新版族 duration 是整数 3..15(官方枚举 3-15);clamp 到该区间。 */
function v2Duration(seconds: number | undefined): number | undefined {
  if (seconds === undefined) return undefined;
  return Math.max(3, Math.min(15, Math.round(seconds)));
}

const V1_VIDEO_ASPECTS = new Set(['16:9', '9:16', '1:1']);
const V1_IMAGE_ASPECTS = new Set([
  '16:9',
  '9:16',
  '1:1',
  '4:3',
  '3:4',
  '3:2',
  '2:3',
  '21:9',
]);

/** 值域外的比例不送(端点默认 16:9),不硬报错 —— 表单侧本就收窄过。 */
function pickAspect(
  aspectRatio: string | undefined,
  allowed: Set<string>
): string | undefined {
  return aspectRatio && allowed.has(aspectRatio) ? aspectRatio : undefined;
}

/** 新版族 resolution 枚举 720p|1080p|4k;钉档优先,其次请求值,缺省不送。 */
function v2Resolution(
  requestResolution: string | undefined,
  pin: '720p' | '1080p' | undefined
): string | undefined {
  if (pin) return pin;
  if (
    requestResolution === '720p' ||
    requestResolution === '1080p' ||
    requestResolution === '4k'
  ) {
    return requestResolution;
  }
  return undefined;
}

/** 图像 resolutionTier 1k|2k → 端点同名枚举;4k 档官方图像端点未收,回落 2k。 */
function v1ImageResolution(tier: string | undefined): '1k' | '2k' | undefined {
  if (tier === '1k' || tier === '2k') return tier;
  if (tier === '4k') return '2k';
  return undefined;
}

function requireField(
  value: string | undefined,
  name: string,
  path: string
): string {
  if (!value) {
    throw new ProviderError('invalid', `kling: ${path} requires ${name}`);
  }
  return value;
}

// ---------------------------------------------------------------------------
// 请求体构造
// ---------------------------------------------------------------------------

export function buildKlingCreateBody(
  request: AsyncDispatchRequest,
  endpoint: KlingEndpoint
): Record<string, unknown> {
  switch (endpoint.path) {
    case 'v1/videos/text2video':
    case 'v1/videos/image2video': {
      // sound 仅 V2.6+ 支持(官方文档原文);2.5-turbo 收到会 422,故只在
      // 支持的模型上翻译 generateAudio。其余模型该字段不送。
      const supportsSound = endpoint.modelName === 'kling-v2-6';
      const body: Record<string, unknown> = {
        model_name: endpoint.modelName ?? 'kling-v2-6',
        prompt: request.prompt,
        mode: endpoint.mode ?? 'std',
      };
      if (endpoint.path === 'v1/videos/image2video') {
        // 首帧 image 与尾帧 image_tail 至少其一(官方文档原文)。
        const first = request.imageUrl ?? request.imageUrls?.[0];
        if (!first && !request.endImageUrl) {
          throw new ProviderError(
            'invalid',
            'kling: image2video requires imageUrl or endImageUrl'
          );
        }
        if (first) body.image = first;
        if (request.endImageUrl) body.image_tail = request.endImageUrl;
      }
      if (request.negativePrompt) body.negative_prompt = request.negativePrompt;
      const duration = v1Duration(request.durationSeconds);
      if (duration) body.duration = duration;
      const aspect = pickAspect(request.aspectRatio, V1_VIDEO_ASPECTS);
      if (aspect) body.aspect_ratio = aspect;
      if (supportsSound && request.generateAudio !== undefined) {
        body.sound = request.generateAudio ? 'on' : 'off';
      }
      return body;
    }

    case 'v1/videos/motion-control': {
      // TODO(未核实):经典族 motion-control 的官方字段表页面已下线跳转新版,
      // 以下字段名依 fal OpenAPI 镜像(0047 头注:image_url/video_url/
      // character_orientation 必填)与第三方镜像站,上线前必须实测复核。
      return {
        model_name: endpoint.modelName ?? 'kling-v2-6',
        image_url: requireField(request.imageUrl, 'imageUrl', endpoint.path),
        video_url: requireField(request.videoUrl, 'videoUrl', endpoint.path),
        character_orientation:
          (request.toolParams?.characterOrientation as string | undefined) ??
          'video',
        mode: endpoint.mode ?? 'std',
        ...(request.prompt ? { prompt: request.prompt } : {}),
      };
    }

    case 'v1/videos/lip-sync': {
      const videoUrl = requireField(request.videoUrl, 'videoUrl', endpoint.path);
      if (request.audioUrl) {
        return {
          input: {
            video_url: videoUrl,
            mode: 'audio2video',
            audio_type: 'url',
            audio_url: request.audioUrl,
          },
        };
      }
      // 文本驱动档:官方 voice_id 列表未随文档页取证,经 toolParams 透传。
      const text = request.toolParams?.text as string | undefined;
      const voiceId = request.toolParams?.voiceId as string | undefined;
      if (!text || !voiceId) {
        throw new ProviderError(
          'invalid',
          'kling: lip-sync requires audioUrl, or toolParams.text + toolParams.voiceId'
        );
      }
      return {
        input: {
          video_url: videoUrl,
          mode: 'text2video',
          text,
          voice_id: voiceId,
          voice_language:
            (request.toolParams?.voiceLanguage as string | undefined) ?? 'en',
          ...(typeof request.toolParams?.voiceSpeed === 'number'
            ? { voice_speed: request.toolParams.voiceSpeed }
            : {}),
        },
      };
    }

    case 'v1/videos/avatar/image2video': {
      return {
        image: requireField(request.imageUrl, 'imageUrl', endpoint.path),
        sound_file: requireField(request.audioUrl, 'audioUrl', endpoint.path),
        ...(request.prompt ? { prompt: request.prompt } : {}),
        mode: endpoint.mode ?? 'std',
      };
    }

    case 'v1/images/generations': {
      const reference = request.imageUrls?.[0] ?? request.imageUrl;
      const body: Record<string, unknown> = {
        model_name: endpoint.modelName ?? 'kling-v3',
        prompt: request.prompt,
        // n 上限 9(官方枚举 [1,9]);任务级原生多张,无需串行拆批。
        n: Math.max(1, Math.min(request.n ?? 1, 9)),
      };
      if (reference) {
        body.image = reference;
        // 官方:图生图场景不支持 negative_prompt —— 不送,不静默吞。
      } else if (request.negativePrompt) {
        body.negative_prompt = request.negativePrompt;
      }
      const resolution = v1ImageResolution(request.resolutionTier);
      if (resolution) body.resolution = resolution;
      const aspect = pickAspect(request.aspectRatio, V1_IMAGE_ASPECTS);
      if (aspect) body.aspect_ratio = aspect;
      return body;
    }

    case 'text-to-video/kling-3.0':
    case 'text-to-video/kling-3.0-turbo':
    case 'image-to-video/kling-3.0':
    case 'image-to-video/kling-3.0-turbo': {
      const settings: Record<string, unknown> = {};
      const resolution = v2Resolution(
        request.resolution,
        endpoint.resolutionPin
      );
      if (resolution) settings.resolution = resolution;
      const duration = v2Duration(request.durationSeconds);
      if (duration !== undefined) settings.duration = duration;
      settings.audio = request.generateAudio ? 'native' : 'off';
      if (request.toolParams?.multiShot === true) settings.multi_shot = true;

      if (endpoint.path.startsWith('text-to-video/')) {
        const aspect = pickAspect(request.aspectRatio, V1_VIDEO_ASPECTS);
        if (aspect) settings.aspect_ratio = aspect;
        return { prompt: request.prompt, settings };
      }
      // 图生视频:contents 承载 prompt + 帧图;宽高比由首帧决定(官方无
      // aspect_ratio 字段)。
      const first = request.imageUrl ?? request.imageUrls?.[0];
      const contents: Record<string, unknown>[] = [
        { type: 'prompt', text: request.prompt },
      ];
      if (first) contents.push({ type: 'first_frame', url: first });
      if (request.endImageUrl) {
        // TODO(未核实):尾帧素材 type 名(推断 'last_frame',官方
        // image-to-video 页示例只展示了 first_frame),上线前实测复核。
        contents.push({ type: 'last_frame', url: request.endImageUrl });
      }
      if (!first && !request.endImageUrl) {
        throw new ProviderError(
          'invalid',
          'kling: image-to-video requires imageUrl or endImageUrl'
        );
      }
      return { contents, settings };
    }

    case 'omni-video/kling-3.0-omni': {
      // TODO(未核实):Omni 的 contents 素材语义(参考图/参考视频的角色)官方
      // 页只展示了 prompt 示例;image/video 素材 type 名与 motion-control
      // 取证页一致,角色区分(首帧 vs 参考)未核实,上线前实测复核。
      const contents: Record<string, unknown>[] = [
        { type: 'prompt', text: request.prompt },
      ];
      const image = request.imageUrl ?? request.imageUrls?.[0];
      if (image) contents.push({ type: 'image', url: image });
      if (request.videoUrl) contents.push({ type: 'video', url: request.videoUrl });
      const settings: Record<string, unknown> = {
        audio: request.generateAudio ? 'native' : 'off',
      };
      const resolution = v2Resolution(request.resolution, undefined);
      if (resolution) settings.resolution = resolution;
      const duration = v2Duration(request.durationSeconds);
      if (duration !== undefined) settings.duration = duration;
      if (request.toolParams?.multiShot === true) settings.multi_shot = true;
      return { contents, settings };
    }

    case 'motion-control/kling-3.0': {
      // 已取证(官方动作控制页 2026-10-16):contents = prompt + image(形象
      // 参考)+ video(动作参考),settings.character_orientation image|video、
      // resolution 720p|1080p、audio original|off(保留参考视频原声)。
      const contents: Record<string, unknown>[] = [];
      if (request.prompt) contents.push({ type: 'prompt', text: request.prompt });
      contents.push({
        type: 'image',
        url: requireField(request.imageUrl, 'imageUrl', endpoint.path),
      });
      contents.push({
        type: 'video',
        url: requireField(request.videoUrl, 'videoUrl', endpoint.path),
      });
      const settings: Record<string, unknown> = {
        character_orientation:
          (request.toolParams?.characterOrientation as string | undefined) ??
          'video',
        resolution: v2Resolution(request.resolution, endpoint.resolutionPin) ??
          '720p',
        audio:
          request.toolParams?.keepOriginalSound === false ? 'off' : 'original',
      };
      return { contents, settings };
    }

    default:
      throw new ProviderError(
        'invalid',
        `kling: no dialect for ${endpoint.path}`
      );
  }
}
