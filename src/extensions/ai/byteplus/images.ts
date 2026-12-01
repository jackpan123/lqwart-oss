/**
 * BytePlus ModelArk Seedream 图像适配器(slug `byteplus`,2026-10-17 直采)。
 *
 * 上游与 src/extensions/ai/seedream/images.ts 同 API(OpenAI 兼容
 * `POST {base}/images/generations`,Bearer),方言与资金纪律逐条沿用
 * seedream 样板:
 *   - n>1 串行 n 次单张请求(组图模式 max_images 是上限不是张数,预扣按 n
 *     的张数契约由适配器自己保证,上限 8 = accept.ts 计费上限);
 *   - i2i 参考图:顶层 `image` 单图为 string、多图为 string[],prompt 保持 string;
 *   - `watermark: false`(官方默认 true);
 *   - 错误四分类 ProviderError。
 *
 * 双部署面:opts.baseUrl(BYTEPLUS_BASE_URL)指向国内火山方舟
 * (https://ark.cn-beijing.volces.com/api/v3)即用国内面;模型 id 在两侧
 * 不同(国际 dreamina-/seedream- 前缀;国内 doubao- 前缀),由路由行
 * provider_model_id 承载,适配器不翻译。
 *
 * 2026-10-17 真key实测(seedream-4-0-250828,1024x1024 t2i,4.9s 返回):
 *   - 响应 data 项实键 { b64_json, size };未传 output_format 时默认 JPEG
 *     字节(b64 解码后 JFIF),sniffImageBytes 判型照旧适用;
 *   - 响应带 usage { generated_images, output_tokens, total_tokens }
 *     (1024x1024 实收 4096 output_tokens),透传进 responseMeta.usage
 *     (n>1 串行时逐次收集为数组);
 *   - 错误信封 OpenAI 形 { error: { code, message, param, type } };
 *     模型未激活 = HTTP 404 code=ModelNotOpen → invalid 终态(账户配置态,
 *     不重试、不跳路由),免费鉴权探针 = GET {base}/models(200=密钥有效)。
 */
import {
  ProviderError,
  type ImageDispatchRequest,
  type ImageDispatchResult,
  type ImageProviderAdapter,
} from '@/platform/kernel/provider';
import { sniffImageBytes } from '@/extensions/ai/image-bytes';
import { seedreamSizeParam } from '@/extensions/ai/image-size';

export const DEFAULT_BYTEPLUS_ARK_BASE_URL =
  'https://ark.ap-southeast.bytepluses.com/api/v3';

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
): Promise<{
  images: ImageDispatchResult['images'];
  usage?: Record<string, unknown>;
}> {
  const base = (opts.baseUrl ?? DEFAULT_BYTEPLUS_ARK_BASE_URL).replace(
    /\/+$/,
    ''
  );
  const refs = request.imageUrls ?? [];

  // 官方 Image generation API(2026-10-18 核对):prompt:string,
  // image:string|string[];多参考按传入顺序保留,不使用聊天消息的 parts 方言。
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
      // manifest 为 Vision/VOD 合成 Bearer|AK|SK;ModelArk 只接收第一段。
      authorization: `Bearer ${opts.apiKey.split('|')[0]}`,
    },
    body: JSON.stringify(body),
    signal: opts.signal,
  });
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw mappedError(
      response.status,
      `byteplus: images ${response.status} ${text.slice(0, 300)}`
    );
  }
  const payload = (await response.json()) as {
    data?: { b64_json?: string; url?: string; size?: string }[];
    usage?: Record<string, unknown>;
  };
  const items = payload.data ?? [];
  if (items.length === 0) {
    throw new ProviderError('invalid', 'byteplus: no images in response');
  }

  const images: ImageDispatchResult['images'] = [];
  for (const item of items) {
    if (item.b64_json) {
      const bytes = new Uint8Array(Buffer.from(item.b64_json, 'base64'));
      if (bytes.length === 0) {
        throw new ProviderError('invalid', 'byteplus: empty image payload');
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
          `byteplus: image download ${download.status}`,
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
      'byteplus: image item has neither b64_json nor url'
    );
  }
  return { images, usage: payload.usage };
}

export const byteplusImages: ImageProviderAdapter = {
  slug: 'byteplus',

  async generate(
    request: ImageDispatchRequest,
    opts: { apiKey: string; baseUrl?: string; signal?: AbortSignal }
  ): Promise<ImageDispatchResult> {
    // 张数契约:串行 n 次单张请求(上限 8 = accept.ts 计费上限)。
    const count = Math.max(1, Math.min(request.n ?? 1, 8));
    const images: ImageDispatchResult['images'] = [];
    const usages: Record<string, unknown>[] = [];
    for (let i = 0; i < count; i++) {
      const once = await generateOnce(request, opts);
      images.push(...once.images);
      if (once.usage) usages.push(once.usage);
    }
    return {
      images,
      costUsd: null, // ModelArk 不回带内成本;估算走 model_price.unit_cost_usd_est
      providerTaskId: null,
      responseMeta: {
        model: request.providerModelId,
        imageCount: images.length,
        requestedCount: count,
        // 实测响应带 usage(见头注 2026-10-17);n>1 时逐次一条,序与 images 对齐。
        ...(usages.length > 0 ? { usage: usages } : {}),
      },
    };
  },
};
