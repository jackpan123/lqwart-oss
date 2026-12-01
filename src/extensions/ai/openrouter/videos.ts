/**
 * OpenRouter video adapter (async lane, ADR 0002 §2.2).
 *
 * POST /api/v1/videos -> 202 {id, polling_url} -> webhook (signed) and/or
 * poll GET /api/v1/videos/{id} -> download via unsigned_urls / {id}/content.
 * Jobs can expire; content-URL retention is undocumented — persist to R2
 * promptly on completion (the workflow's persist step streams the download
 * body straight into R2; bytes never cross a step boundary).
 */
import {
  ProviderError,
  type AsyncDispatchRequest,
  type AsyncJobSnapshot,
  type AsyncProviderAdapter,
  type ProviderOpts,
} from '@/platform/kernel/provider';
import { z } from 'zod';

const DEFAULT_BASE_URL = 'https://openrouter.ai';

const jobSchema = z.object({
  id: z.string(),
  status: z.enum([
    'pending',
    'in_progress',
    'completed',
    'failed',
    'cancelled',
    'expired',
  ]),
  polling_url: z.string().optional(),
  unsigned_urls: z.array(z.string()).optional(),
  usage: z.object({ cost: z.number().optional() }).partial().optional(),
  error: z.unknown().optional(),
});

function toSnapshot(parsed: z.infer<typeof jobSchema>): AsyncJobSnapshot {
  return {
    providerTaskId: parsed.id,
    status: parsed.status,
    unsignedUrls: parsed.unsigned_urls ?? [],
    costUsd: parsed.usage?.cost ?? null,
    errorMessage:
      parsed.error === undefined ? null : String(parsed.error).slice(0, 300),
  };
}

async function throwHttpError(response: Response): Promise<never> {
  const body = await response.text().catch(() => '');
  const snippet = body.slice(0, 300);
  if (response.status === 401 || response.status === 402) {
    throw new ProviderError(
      'auth',
      `openrouter videos ${response.status}: ${snippet}`,
      response.status
    );
  }
  if (response.status === 429 || response.status >= 500) {
    throw new ProviderError(
      'transient',
      `openrouter videos ${response.status}: ${snippet}`,
      response.status
    );
  }
  const kind = /moderat|flagged|policy|refus/i.test(body)
    ? 'refused'
    : 'invalid';
  throw new ProviderError(
    kind,
    `openrouter videos ${response.status}: ${snippet}`,
    response.status
  );
}

export const openRouterVideos: AsyncProviderAdapter = {
  slug: 'openrouter',
  webhookCapable: true,

  /** 202-accepted job creation. NOTE: no documented client idempotency key
   *  on creation — a create whose outcome is unknown must NEVER be blindly
   *  retried (kernel rule); the caller parks the job in RECONCILING. */
  async create(
    request: AsyncDispatchRequest,
    opts: ProviderOpts
  ): Promise<AsyncJobSnapshot> {
    const response = await fetch(
      `${opts.baseUrl ?? DEFAULT_BASE_URL}/api/v1/videos`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${opts.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: request.providerModelId,
          prompt: request.prompt,
          ...(request.durationSeconds
            ? { duration: request.durationSeconds }
            : {}),
          ...(request.resolution ? { resolution: request.resolution } : {}),
          ...(request.generateAudio === undefined
            ? {}
            : { generate_audio: request.generateAudio }),
          ...(request.callbackUrl ? { callback_url: request.callbackUrl } : {}),
          ...(request.seed === undefined ? {} : { seed: request.seed }),
        }),
      }
    );
    if (!response.ok) await throwHttpError(response);
    const parsed = jobSchema.safeParse(await response.json());
    if (!parsed.success) {
      throw new ProviderError(
        'invalid',
        `openrouter videos response shape: ${parsed.error.message.slice(0, 200)}`
      );
    }
    return toSnapshot(parsed.data);
  },

  /** Authoritative poll — webhooks are an accelerator, never the authority. */
  async get(
    providerTaskId: string,
    opts: ProviderOpts
  ): Promise<AsyncJobSnapshot> {
    const response = await fetch(
      `${opts.baseUrl ?? DEFAULT_BASE_URL}/api/v1/videos/${providerTaskId}`,
      { headers: { Authorization: `Bearer ${opts.apiKey}` } }
    );
    if (!response.ok) await throwHttpError(response);
    const parsed = jobSchema.safeParse(await response.json());
    if (!parsed.success) {
      throw new ProviderError(
        'invalid',
        `openrouter videos response shape: ${parsed.error.message.slice(0, 200)}`
      );
    }
    return toSnapshot(parsed.data);
  },

  /** Streams the finished video; caller pipes response.body into R2. */
  async downloadContent(
    snapshot: AsyncJobSnapshot,
    opts: ProviderOpts & { index?: number }
  ): Promise<Response> {
    const url =
      snapshot.unsignedUrls[opts.index ?? 0] ??
      `${opts.baseUrl ?? DEFAULT_BASE_URL}/api/v1/videos/${snapshot.providerTaskId}/content?index=${opts.index ?? 0}`;
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${opts.apiKey}` },
    });
    if (!response.ok || !response.body) {
      throw new ProviderError(
        response.status === 429 || response.status >= 500
          ? 'transient'
          : 'invalid',
        `openrouter video content ${response.status}`,
        response.status
      );
    }
    return response;
  },
};
