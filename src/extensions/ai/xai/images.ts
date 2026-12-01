/**
 * xAI 官方图像适配器(Grok Imagine;ADR 0006 R3)。
 *
 * 协议(2026-08 docs.x.ai REST 参考实证):
 * - t2i:POST /v1/images/generations {model, prompt, n, response_format}
 *   → { data: [{ url | b64_json, mime_type, revised_prompt }] }
 * - i2i:POST /v1/images/edits {model, prompt, image:{url,type:'image_url'}}
 *   同一 data 形状。edits 只收**单图**;我们的 i2i 请求首图为主图,多参考图
 *   官方 edits 不收 —— 只送首图(其余参考图语义对官方端点无对等物)。
 * - 无 aspect_ratio/resolution/quality 字段(比例靠 prompt 表达,fal 方言
 *   才有枚举)——UI 输出四件在此**一律不送**,与「未知端点不送未知字段」
 *   的适配器纪律一致。
 * - usage.cost_in_usd_ticks 有值,但刻度(1 tick = $1e-8)下样例数字与
 *   官方价签对不上(存疑面);按 fal 同款口径 costUsd=null,ticks 原样留在
 *   responseMeta 供对账。
 */
import {
  ProviderError,
  type ImageDispatchRequest,
  type ImageDispatchResult,
  type ImageProviderAdapter,
} from '@/platform/kernel/provider';

const BASE_URL = 'https://api.x.ai/v1/images';

const EXT_BY_MIME: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};

interface XaiImageItem {
  url?: string;
  b64_json?: string;
  mime_type?: string;
  revised_prompt?: string;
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

async function decodeItem(
  item: XaiImageItem
): Promise<{ bytes: Uint8Array; contentType: string; ext: string }> {
  const mimeType = item.mime_type ?? 'image/png';
  if (item.b64_json) {
    const bytes = new Uint8Array(Buffer.from(item.b64_json, 'base64'));
    if (bytes.length === 0) {
      throw new ProviderError('invalid', 'xai: empty b64 image');
    }
    return { bytes, contentType: mimeType, ext: EXT_BY_MIME[mimeType] ?? 'png' };
  }
  if (item.url) {
    const download = await fetch(item.url);
    if (!download.ok) {
      throw new ProviderError(
        download.status >= 500 ? 'transient' : 'invalid',
        `xai: image download ${download.status}`,
        download.status
      );
    }
    const bytes = new Uint8Array(await download.arrayBuffer());
    const contentType =
      mimeType || download.headers.get('content-type') || 'image/png';
    return { bytes, contentType, ext: EXT_BY_MIME[contentType] ?? 'png' };
  }
  throw new ProviderError('invalid', 'xai: image item has neither url nor b64_json');
}

export const xaiImages: ImageProviderAdapter = {
  slug: 'xai',

  async generate(
    request: ImageDispatchRequest,
    opts: { apiKey: string; signal?: AbortSignal }
  ): Promise<ImageDispatchResult> {
    const isEdit = (request.imageUrls?.length ?? 0) > 0;
    const endpoint = isEdit ? `${BASE_URL}/edits` : `${BASE_URL}/generations`;
    const body: Record<string, unknown> = {
      model: request.providerModelId,
      prompt: request.prompt,
    };
    if (isEdit) {
      body.image = { url: request.imageUrls![0], type: 'image_url' };
    } else {
      body.response_format = 'b64_json';
      // 上限 8 = accept.ts 计费上限;xAI images 的 n 值域 1..10,8 在内。
      const count = Math.max(1, Math.min(request.n ?? 1, 8));
      if (count > 1) body.n = count;
    }

    const response = await fetch(endpoint, {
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
        `xai: images ${response.status} ${text.slice(0, 300)}`
      );
    }
    const payload = (await response.json()) as {
      data?: XaiImageItem[];
      usage?: { cost_in_usd_ticks?: number };
    };
    const items = payload.data ?? [];
    if (items.length === 0) {
      throw new ProviderError('invalid', 'xai: no images in response');
    }

    const images = [];
    for (const item of items) {
      images.push(await decodeItem(item));
    }
    return {
      images,
      // 刻度存疑,不进 margin 口径(见文件头注)。
      costUsd: null,
      providerTaskId: null,
      responseMeta: {
        model: request.providerModelId,
        imageCount: images.length,
        ...(payload.usage?.cost_in_usd_ticks !== undefined
          ? { costInUsdTicks: payload.usage.cost_in_usd_ticks }
          : {}),
      },
    };
  },
};
