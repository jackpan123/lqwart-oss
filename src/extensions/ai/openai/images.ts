/**
 * OpenAI 官方图像适配器(gpt-image 系;ADR 0006 R3)。
 *
 * t2i:POST /v1/images/generations(response_format=b64_json);
 * i2i:POST /v1/images/edits(multipart:model + image[] + prompt)。edits 收
 * 最多 ~10 张输入图,我们的参考图首图为主图、其余依序作 image[] 字段。
 *
 * 输出参数方言(与 fal 的 openai/gpt-image 方言同源):
 * - size:6 个 preset(auto/1024x1024/1536x1024/1024x1536/…),比例按最近档;
 * - quality:auto/low/medium/high 直传;
 * - output_format:png/jpeg/webp 直传;
 * - resolutionTier:无对等字段,不送。
 */
import {
  ProviderError,
  type ImageDispatchRequest,
  type ImageDispatchResult,
  type ImageProviderAdapter,
} from '@/platform/kernel/provider';
import { sniffImageBytes } from '@/extensions/ai/image-bytes';

const GENERATIONS_URL = 'https://api.openai.com/v1/images/generations';
const EDITS_URL = 'https://api.openai.com/v1/images/edits';

function sizeFor(aspectRatio: string | undefined): string {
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

function mappedError(status: number, message: string): ProviderError {
  if (status === 401 || status === 403) {
    return new ProviderError('auth', message, status);
  }
  if (status === 429 || status >= 500) {
    return new ProviderError('transient', message, status);
  }
  return new ProviderError('invalid', message, status);
}

async function fetchImageBlob(
  url: string,
  fileName: string
): Promise<Blob> {
  let response: Response;
  try {
    response = await fetch(url);
  } catch {
    throw new ProviderError('invalid', `openai: input image fetch failed ${url}`);
  }
  if (!response.ok) {
    throw new ProviderError(
      response.status >= 500 ? 'transient' : 'invalid',
      `openai: input image download ${response.status}`,
      response.status
    );
  }
  const contentType = response.headers.get('content-type') ?? 'image/png';
  return new Blob([await response.arrayBuffer()], { type: contentType });
}

export const openaiImages: ImageProviderAdapter = {
  slug: 'openai',

  async generate(
    request: ImageDispatchRequest,
    opts: { apiKey: string; signal?: AbortSignal }
  ): Promise<ImageDispatchResult> {
    const isEdit = (request.imageUrls?.length ?? 0) > 0;
    const shared: Record<string, string> = {
      model: request.providerModelId,
      size: sizeFor(request.aspectRatio),
      ...(request.quality && request.quality !== 'auto'
        ? { quality: request.quality }
        : {}),
      ...(request.outputFormat
        ? { output_format: request.outputFormat }
        : {}),
    };

    let response: Response;
    if (isEdit) {
      const form = new FormData();
      for (const [key, value] of Object.entries(shared)) {
        form.append(key, value);
      }
      form.append('prompt', request.prompt);
      const urls = request.imageUrls!;
      for (let i = 0; i < urls.length; i++) {
        form.append('image[]', await fetchImageBlob(urls[i], `ref-${i}.png`));
      }
      response = await fetch(EDITS_URL, {
        method: 'POST',
        headers: { authorization: `Bearer ${opts.apiKey}` },
        body: form,
        signal: opts.signal,
      });
    } else {
      const body: Record<string, unknown> = {
        ...shared,
        prompt: request.prompt,
        response_format: 'b64_json',
      };
      // 上限 8 = accept.ts 计费上限;OpenAI images 的 n 值域 1..10,8 在内。
      const count = Math.max(1, Math.min(request.n ?? 1, 8));
      if (count > 1) body.n = count;
      response = await fetch(GENERATIONS_URL, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${opts.apiKey}`,
        },
        body: JSON.stringify(body),
        signal: opts.signal,
      });
    }

    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw mappedError(
        response.status,
        `openai: images ${response.status} ${text.slice(0, 300)}`
      );
    }
    const payload = (await response.json()) as {
      data?: { b64_json?: string }[];
    };
    const items = payload.data ?? [];
    if (items.length === 0) {
      throw new ProviderError('invalid', 'openai: no images in response');
    }

    const images = items.map((item) => {
      if (!item.b64_json) {
        throw new ProviderError('invalid', 'openai: image without b64_json');
      }
      const bytes = new Uint8Array(Buffer.from(item.b64_json, 'base64'));
      if (bytes.length === 0) {
        throw new ProviderError('invalid', 'openai: empty image payload');
      }
      // b64_json 不回 mime:output_format 可能是 jpeg/webp,按字节头判定。
      const { contentType, ext } = sniffImageBytes(bytes);
      return { bytes, contentType, ext };
    });
    return {
      images,
      costUsd: null,
      providerTaskId: null,
      responseMeta: {
        model: request.providerModelId,
        imageCount: images.length,
      },
    };
  },
};
