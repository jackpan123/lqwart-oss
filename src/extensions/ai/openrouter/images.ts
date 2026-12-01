/**
 * OpenRouter Image API adapter (sync lane, ADR 0002 §2.2/§2.4).
 *
 * POST /api/v1/images returns base64-only payloads (no hosted URL): there is
 * no URL-expiry window at all, but bytes must stream to R2 inside the
 * calling step and never cross a step boundary (1MiB cap). This adapter
 * decodes to Uint8Array and returns bytes + a byte-free response snapshot.
 *
 * Plain fetch by design: @openrouter/ai-sdk-provider has no image/video
 * support in any version (evidence doc §4).
 */
import {
  ProviderError,
  type ImageDispatchRequest,
  type ImageDispatchResult,
  type ImageProviderAdapter,
} from '@/platform/kernel/provider';
import { z } from 'zod';

const DEFAULT_BASE_URL = 'https://openrouter.ai';

const responseSchema = z.object({
  created: z.number().optional(),
  data: z
    .array(
      z.object({
        b64_json: z.string(),
        media_type: z.string().optional(),
      })
    )
    .min(1),
  usage: z.object({ cost: z.number().optional() }).partial().optional(),
});

const EXT_BY_CONTENT_TYPE: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
};

function decodeBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export const openRouterImages: ImageProviderAdapter = {
  slug: 'openrouter',

  async generate(
    request: ImageDispatchRequest,
    opts: { apiKey: string; baseUrl?: string; signal?: AbortSignal }
  ): Promise<ImageDispatchResult> {
    const response = await fetch(
      `${opts.baseUrl ?? DEFAULT_BASE_URL}/api/v1/images`,
      {
        method: 'POST',
        signal: opts.signal,
        headers: {
          Authorization: `Bearer ${opts.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: request.providerModelId,
          prompt: request.prompt,
          n: request.n ?? 1,
        }),
      }
    );

    if (!response.ok) {
      const body = await response.text().catch(() => '');
      const snippet = body.slice(0, 300);
      if (response.status === 401 || response.status === 402) {
        throw new ProviderError(
          'auth',
          `openrouter auth/billing ${response.status}: ${snippet}`,
          response.status
        );
      }
      if (response.status === 429 || response.status >= 500) {
        throw new ProviderError(
          'transient',
          `openrouter ${response.status}: ${snippet}`,
          response.status
        );
      }
      // OpenRouter surfaces content-policy refusals as 4xx with a moderation
      // message; treat flagged/moderation wording as refusal, rest invalid.
      const kind = /moderat|flagged|policy|refus/i.test(body)
        ? 'refused'
        : 'invalid';
      throw new ProviderError(
        kind,
        `openrouter ${response.status}: ${snippet}`,
        response.status
      );
    }

    const parsed = responseSchema.safeParse(await response.json());
    if (!parsed.success) {
      throw new ProviderError(
        'invalid',
        `openrouter response shape: ${parsed.error.message.slice(0, 200)}`
      );
    }

    const images = parsed.data.data.map((item) => {
      const contentType = item.media_type ?? 'image/png';
      return {
        bytes: decodeBase64(item.b64_json),
        contentType,
        ext: EXT_BY_CONTENT_TYPE[contentType] ?? 'png',
      };
    });

    return {
      images,
      costUsd: parsed.data.usage?.cost ?? null,
      providerTaskId: null,
      responseMeta: {
        created: parsed.data.created ?? null,
        imageCount: images.length,
        costUsd: parsed.data.usage?.cost ?? null,
      },
    };
  },
};
