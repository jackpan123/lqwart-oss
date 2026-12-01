/**
 * Reve 官方图像适配器(ADR 0006 R3)。
 *
 * v2/image/create:一次请求即同步返回生成图(base64),无任务号。t2i 与 i2i
 * 同端点:references 数组出现即编辑语义;单次最多 8 张参考图(超出 →
 * invalid,契约内 max 就是 8,端点在读文件前先拒)。
 *
 * 输出四件的方言:
 * - aspect_ratio:UI 10 档直传(枚举外交不送);
 * - resolutionTier/quality/outputFormat:端点无对等字段,一律不送 ——
 *   Reve 返回自带大图(16:9 ≈ 5408x3072 量级)。
 * - prompt > 4000 字符 → invalid(端点先拒,我们不送)。
 *
 * 生成耗时 40-80s:同步车道预算(5 分钟)足够;请求超时上限 240s,超时按
 * transient 抛(stepRetry 有界重试一次)。
 */
import {
  ProviderError,
  type ImageDispatchRequest,
  type ImageDispatchResult,
  type ImageProviderAdapter,
} from '@/platform/kernel/provider';
import { sniffImageBytes } from '@/extensions/ai/image-bytes';

const CREATE_URL = 'https://api.reve.com/v2/image/create';

const MAX_PROMPT_CHARS = 4000;
const MAX_REFERENCES = 8;
const REQUEST_TIMEOUT_MS = 240_000;

const REVE_ASPECTS = new Set([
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

function mappedError(status: number, message: string): ProviderError {
  if (status === 401 || status === 403) {
    return new ProviderError('auth', message, status);
  }
  if (status === 429 || status >= 500) {
    return new ProviderError('transient', message, status);
  }
  return new ProviderError('invalid', message, status);
}

async function fetchReference(url: string): Promise<string> {
  let response: Response;
  try {
    response = await fetch(url);
  } catch {
    throw new ProviderError('invalid', `reve: reference fetch failed ${url}`);
  }
  if (!response.ok) {
    throw new ProviderError(
      response.status >= 500 ? 'transient' : 'invalid',
      `reve: reference download ${response.status}`,
      response.status
    );
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  return Buffer.from(bytes).toString('base64');
}

function decodeImage(image: unknown): {
  bytes: Uint8Array;
  contentType: string;
  ext: string;
} {
  if (typeof image !== 'string' || image.length === 0) {
    throw new ProviderError('invalid', 'reve: no image data in response');
  }
  let payload = image;
  if (payload.startsWith('data:')) {
    const match = /^data:(image\/[a-z0-9.+-]+);base64,/i.exec(payload);
    if (!match) {
      throw new ProviderError('invalid', 'reve: unsupported image encoding');
    }
    payload = payload.slice(match[0].length);
  }
  const bytes = new Uint8Array(Buffer.from(payload, 'base64'));
  if (bytes.length === 0) {
    throw new ProviderError('invalid', 'reve: empty image payload');
  }
  const { contentType, ext } = sniffImageBytes(bytes);
  return { bytes, contentType, ext };
}

export const reveImages: ImageProviderAdapter = {
  slug: 'reve',

  async generate(
    request: ImageDispatchRequest,
    opts: { apiKey: string; signal?: AbortSignal }
  ): Promise<ImageDispatchResult> {
    if ([...request.prompt].length > MAX_PROMPT_CHARS) {
      throw new ProviderError(
        'invalid',
        `reve: prompt exceeds ${MAX_PROMPT_CHARS} characters`
      );
    }
    const refs = request.imageUrls ?? [];
    if (refs.length > MAX_REFERENCES) {
      throw new ProviderError(
        'invalid',
        `reve: at most ${MAX_REFERENCES} references (got ${refs.length})`
      );
    }
    const references: { data: string }[] = [];
    for (const url of refs) {
      references.push({ data: await fetchReference(url) });
    }

    const body: Record<string, unknown> = {
      prompt: request.prompt,
      version: request.providerModelId,
      ...(request.aspectRatio && REVE_ASPECTS.has(request.aspectRatio)
        ? { aspect_ratio: request.aspectRatio }
        : {}),
      ...(references.length > 0 ? { references } : {}),
    };

    let response: Response;
    const signals = [AbortSignal.timeout(REQUEST_TIMEOUT_MS)];
    if (opts.signal) signals.push(opts.signal);
    try {
      response = await fetch(CREATE_URL, {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          authorization: `Bearer ${opts.apiKey}`,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.any(signals),
      });
    } catch (error) {
      if (error instanceof ProviderError) throw error;
      throw new ProviderError(
        'transient',
        `reve: request failed (${String(error).slice(0, 120)})`
      );
    }

    const text = await response.text().catch(() => '');
    let payload: Record<string, unknown> = {};
    try {
      payload = JSON.parse(text) as Record<string, unknown>;
    } catch {
      payload = {};
    }
    if (!response.ok) {
      throw mappedError(
        response.status,
        `reve: create ${response.status} ${String(
          payload.message ?? text.slice(0, 200)
        )}`
      );
    }
    if (payload.content_violation) {
      throw new ProviderError(
        'refused',
        `reve: content violation (${String(payload.content_violation).slice(0, 120)})`
      );
    }
    const image = decodeImage(payload.image);
    return {
      images: [image],
      costUsd: null,
      providerTaskId: null,
      responseMeta: {
        model: request.providerModelId,
        imageCount: 1,
      },
    };
  },
};
