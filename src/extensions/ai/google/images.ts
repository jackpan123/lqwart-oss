/**
 * Google Gemini 官方图像适配器(ADR 0006 R2)—— 满足与 falImages 相同的
 * ImageProviderAdapter 契约:executor 同步图像车道零改动。
 *
 * 协议(官方 generativelanguage v1beta :generateContent,2026-08 实证):
 *   POST https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent
 *   headers: x-goog-api-key: <key>
 *   body: {
 *     contents: [{ role: 'user', parts: [
 *       { text },                    // 首条恒为 prompt
 *       { inlineData: { mimeType, data(base64) } } …   // imageUrls 依序入列
 *     ]}],
 *     generationConfig: {
 *       responseModalities: ['IMAGE'],
 *       imageConfig: { aspectRatio: '16:9' …, imageSize: '1K'|'2K'|'4K' }
 *     }
 *   }
 *   response: candidates[0].content.parts[] 中 inlineData 为生成图(base64)。
 *
 * 方言要点(踩坑记录,来源 blog.wentuo.ai Nano Banana Pro 避坑文):
 * - 分辨率由 imageConfig.imageSize(1K/2K/4K)+ imageConfig.aspectRatio 决定,
 *   **没有** OpenAI 式 size 字段 —— 不送。
 * - 编辑/图生图同一端点:输入图作为 contents.parts 里的 inlineData,不用
 *   别的端点;t2i/i2i 由路由表按 capability 选同一 provider_model_id。
 * - 不支持一次多张(num_images 无对应字段):n>1 时适配器内**串行 n 次
 *   生成**再聚合返回,countMax 钳制(≤8)在 accept 面已兜住。
 * - inlineData 单图 ≤ 4MB(实测 4.5MB 上限附近报错):超过 → invalid 拒单,
 *   money-safe 退款(不硬塞 Files API,那是后续大图上传通道的活)。
 */

import {
  ProviderError,
  type ImageDispatchRequest,
  type ImageDispatchResult,
  type ImageProviderAdapter,
} from '@/platform/kernel/provider';

const ENDPOINT_BASE =
  'https://generativelanguage.googleapis.com/v1beta/models';

/** UI 十档比例与 Gemini 枚举一致(fal NANO_ASPECTS 同源词表)。 */
const GEMINI_ASPECTS = new Set([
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

/** inlineData 单图安全上限(留余量,官方约 4.5MB)。 */
const MAX_INLINE_IMAGE_BYTES = 3_500_000;

const EXT_BY_MIME: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};

interface GeminiInlinePart {
  inlineData: { mimeType: string; data: string };
}

interface GeminiCandidate {
  content?: {
    parts?: GeminiInlinePart[];
  };
  finishReason?: string;
}

interface GeminiGenerateResponse {
  candidates?: GeminiCandidate[];
  promptFeedback?: { blockReason?: string };
}

function mappedError(status: number, message: string): ProviderError {
  if (status === 401 || status === 403) {
    return new ProviderError('auth', message, status);
  }
  if (status === 429 || status >= 500) {
    return new ProviderError('transient', message, status);
  }
  return new ProviderError('invalid', message, status);
}

async function fetchInputImage(url: string): Promise<GeminiInlinePart> {
  let response: Response;
  try {
    response = await fetch(url);
  } catch {
    throw new ProviderError('invalid', `google: input image fetch failed ${url}`);
  }
  if (!response.ok) {
    throw new ProviderError(
      response.status >= 500 ? 'transient' : 'invalid',
      `google: input image download ${response.status}`,
      response.status
    );
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length > MAX_INLINE_IMAGE_BYTES) {
    throw new ProviderError(
      'invalid',
      `google: input image too large for inlineData (${bytes.length} bytes > ${MAX_INLINE_IMAGE_BYTES})`
    );
  }
  const mimeType = response.headers.get('content-type') ?? 'image/png';
  // Buffer 仅在 Cloud Run/node 侧可用 —— 同步图像车道正是 executor 进程。
  const base64 = Buffer.from(bytes).toString('base64');
  return { inlineData: { mimeType, data: base64 } };
}

function buildGenerationConfig(
  request: ImageDispatchRequest
): Record<string, unknown> {
  const config: Record<string, unknown> = {
    responseModalities: ['IMAGE'],
  };
  const imageConfig: Record<string, unknown> = {};
  if (request.aspectRatio && GEMINI_ASPECTS.has(request.aspectRatio)) {
    imageConfig.aspectRatio = request.aspectRatio;
  }
  if (
    request.resolutionTier === '1k' ||
    request.resolutionTier === '2k' ||
    request.resolutionTier === '4k'
  ) {
    imageConfig.imageSize = request.resolutionTier.toUpperCase();
  }
  if (Object.keys(imageConfig).length > 0) {
    config.imageConfig = imageConfig;
  }
  return config;
}

async function generateOnce(
  request: ImageDispatchRequest,
  opts: { apiKey: string; signal?: AbortSignal }
): Promise<GeminiGenerateResponse> {
  const endpoint = `${ENDPOINT_BASE}/${encodeURIComponent(request.providerModelId)}:generateContent`;
  const parts: unknown[] = [{ text: request.prompt }];
  for (const url of request.imageUrls ?? []) {
    parts.push(await fetchInputImage(url));
  }
  const body = {
    contents: [{ role: 'user', parts }],
    generationConfig: buildGenerationConfig(request),
  };
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-goog-api-key': opts.apiKey,
    },
    body: JSON.stringify(body),
    signal: opts.signal,
  });
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw mappedError(
      response.status,
      `google: generateContent ${response.status} ${text.slice(0, 300)}`
    );
  }
  const data = (await response.json()) as GeminiGenerateResponse;
  if (data.promptFeedback?.blockReason) {
    throw new ProviderError(
      'refused',
      `google: prompt blocked (${data.promptFeedback.blockReason})`
    );
  }
  return data;
}

function extractImage(
  data: GeminiGenerateResponse
): { bytes: Uint8Array; contentType: string; ext: string } {
  const parts = data.candidates?.[0]?.content?.parts ?? [];
  const imagePart = parts.find((part) => part.inlineData?.data);
  if (!imagePart?.inlineData) {
    throw new ProviderError(
      'refused',
      `google: no image in response (finish: ${data.candidates?.[0]?.finishReason ?? 'n/a'})`
    );
  }
  const { mimeType, data: base64 } = imagePart.inlineData;
  const contentType = mimeType || 'image/png';
  const bytes = new Uint8Array(Buffer.from(base64, 'base64'));
  if (bytes.length === 0) {
    throw new ProviderError('invalid', 'google: empty image payload');
  }
  return {
    bytes,
    contentType,
    ext: EXT_BY_MIME[contentType] ?? 'png',
  };
}

export const googleImages: ImageProviderAdapter = {
  slug: 'google',

  async generate(
    request: ImageDispatchRequest,
    opts: { apiKey: string; signal?: AbortSignal }
  ): Promise<ImageDispatchResult> {
    // 一次一张;n>1 串行生成(accept 面已钳 1..4)。
    // 串行 n 次(端点一次一张,见头注)。上限 8 = accept.ts 的计费上限,
    // 两处必须同值,否则「按 8 张收费、只生成 4 张」。
    const count = Math.max(1, Math.min(request.n ?? 1, 8));
    const images: ImageDispatchResult['images'] = [];
    for (let i = 0; i < count; i++) {
      const data = await generateOnce(request, opts);
      images.push(extractImage(data));
    }
    return {
      images,
      costUsd: null, // 官方 API 无 in-band cost;margin 走 model_price.unit_cost_usd_est
      providerTaskId: null, // 同步 API 无任务号(契约允许 NULL)
      responseMeta: {
        model: request.providerModelId,
        imageCount: images.length,
      },
    };
  },
};
