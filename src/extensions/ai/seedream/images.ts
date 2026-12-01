/**
 * BytePlus ModelArk Seedream 官方图像适配器(ADR 0006 R3 补)。
 *
 * 协议(2026-10-20 官方 Image generation API 核对:
 * https://docs.byteplus.com/en/docs/modelark/image-generation-api):
 *   POST {baseUrl}/images/generations
 *   headers: Authorization: Bearer <ARK_API_KEY>
 *   body: {
 *     model,                      // dola-seedream-5-0-pro-260628 等
 *     prompt: string,             // 官方 HTTP 字段恒为文本,无多模态 parts 方言
 *     image: string | string[],   // 单参考 string、多参考按序 string[];t2i 省略
 *     size: '1K'|'2K'|'4K'|'WxH', // 比例档 → 显式像素串
 *     response_format: 'b64_json',// url 24h 过期,字节内联更稳
 *     output_format: 'png'|'jpeg',
 *     watermark: false,           // ⚠️ 官方默认 true(右下角 AI 水印)
 *                                 // 组图字段 adapter 不发(见下方 n>1 说明)
 *   }
 *   response: OpenAI 形 { data: [{ b64_json }] }
 *
 * 语义要点:
 * - **n>1 串行 n 次单张请求,不用组图模式**(2026-08-18 生产实锤):
 *   `sequential_image_generation` 的 max_images 是「上限」不是张数——
 *   character suite 的 Describe 面请求 4 张实收 1 张,而 accept 已按 4 张
 *   预扣、settleSuccess 按 creditsCharged 全额 capture,等于「四张的钱、
 *   一张的货」。组图模式的本义是同场景连续叙事图,与「N 个独立候选」
 *   语义也不对口。改为 google/images.ts 同款串行拆批,张数契约由适配器
 *   自己保证(上限 8 = accept.ts 计费上限,两处必须同值)。
 * - i2i 参考图全部走顶层 `image` 字段:单图 string、多图有序 string[],
 *   与官方 Image generation API 一致(2026-10-20 核对:
 *   https://docs.byteplus.com/en/docs/modelark/image-generation-api)。
 *   prompt 恒为 string —— 聊天补全面的 parts 数组不是本端点的请求方言;
 *   多参考时把 prompt 改成 parts 数组会被判 InvalidParameter(param=prompt)。
 * - 参考图顺序 = request.imageUrls 顺序(第 0 张为主图,其余为附加参考),
 *   不重排、不去重、不丢图。
 * - 适配器不判 ref 上限:模型侧 5.0-pro=10、其余=14,超限由端点拒
 *   (invalid,money-safe)。分辨率/计价档位同样不在此处改写:官方 5pro
 *   支持 1K/1.5K/2K 及 921600..4624220 自定义像素数。
 */
import {
  ProviderError,
  type ImageDispatchRequest,
  type ImageDispatchResult,
  type ImageProviderAdapter,
} from '@/platform/kernel/provider';

import { sniffImageBytes } from '@/extensions/ai/image-bytes';
import { seedreamSizeParam } from '@/extensions/ai/image-size';

const DEFAULT_BASE_URL = 'https://ark.ap-southeast.bytepluses.com/api/v3';

function mappedError(status: number, message: string): ProviderError {
  if (status === 401 || status === 403) {
    return new ProviderError('auth', message, status);
  }
  if (status === 429 || status >= 500) {
    return new ProviderError('transient', message, status);
  }
  return new ProviderError('invalid', message, status);
}

async function generateOnce(
  request: ImageDispatchRequest,
  opts: { apiKey: string; baseUrl?: string; signal?: AbortSignal }
): Promise<ImageDispatchResult['images']> {
  const base = (opts.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
  const refs = request.imageUrls ?? [];

  // 官方 Image generation API(2026-10-20 核对):prompt 恒为 string,
  // image 为 string | string[];多参考按 imageUrls 的传入顺序落在顶层
  // image 数组,prompt 不改造、不拆分、不塞图片块。
  // https://docs.byteplus.com/en/docs/modelark/image-generation-api
  const body: Record<string, unknown> = {
    model: request.providerModelId,
    prompt: request.prompt,
    response_format: 'b64_json',
    watermark: false,
  };
  if (refs.length === 1) {
    body.image = refs[0];
  } else if (refs.length > 1) {
    body.image = refs;
  }

  const size = seedreamSizeParam(request.aspectRatio, request.resolutionTier);
  if (size) body.size = size;
  if (request.outputFormat === 'png' || request.outputFormat === 'jpeg') {
    body.output_format = request.outputFormat;
  }

  const response = await fetch(`${base}/images/generations`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${opts.apiKey}`,
    },
    body: JSON.stringify(body),
    signal: opts.signal,
  });
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw mappedError(
      response.status,
      `seedream: images ${response.status} ${text.slice(0, 300)}`
    );
  }
  const payload = (await response.json()) as {
    data?: { b64_json?: string; url?: string }[];
  };
  const items = payload.data ?? [];
  if (items.length === 0) {
    throw new ProviderError('invalid', 'seedream: no images in response');
  }

  const images: ImageDispatchResult['images'] = [];
  for (const item of items) {
    if (item.b64_json) {
      const bytes = new Uint8Array(Buffer.from(item.b64_json, 'base64'));
      if (bytes.length === 0) {
        throw new ProviderError('invalid', 'seedream: empty image payload');
      }
      const { contentType, ext } = sniffImageBytes(bytes);
      images.push({ bytes, contentType, ext });
      continue;
    }
    if (item.url) {
      const download = await fetch(item.url);
      if (!download.ok) {
        throw new ProviderError(
          download.status >= 500 ? 'transient' : 'invalid',
          `seedream: image download ${download.status}`,
          download.status
        );
      }
      const bytes = new Uint8Array(await download.arrayBuffer());
      const contentType = download.headers.get('content-type') ?? 'image/png';
      const { ext } = sniffImageBytes(bytes);
      images.push({ bytes, contentType, ext });
      continue;
    }
    throw new ProviderError(
      'invalid',
      'seedream: image item has neither b64_json nor url'
    );
  }
  if (images.length === 0) {
    throw new ProviderError('invalid', 'seedream: empty image set');
  }
  return images;
}

export const seedreamImages: ImageProviderAdapter = {
  slug: 'seedream',

  async generate(
    request: ImageDispatchRequest,
    opts: { apiKey: string; baseUrl?: string; signal?: AbortSignal }
  ): Promise<ImageDispatchResult> {
    // 串行 n 次单张请求(见头注:组图模式不保证张数,计费却按 n 张预扣)。
    // 上限 8 = accept.ts 计费上限,两处必须同值。
    const count = Math.max(1, Math.min(request.n ?? 1, 8));
    const images: ImageDispatchResult['images'] = [];
    for (let i = 0; i < count; i++) {
      images.push(...(await generateOnce(request, opts)));
    }
    return {
      images,
      costUsd: null,
      providerTaskId: null,
      responseMeta: {
        model: request.providerModelId,
        imageCount: images.length,
        requestedCount: count,
      },
    };
  },
};
