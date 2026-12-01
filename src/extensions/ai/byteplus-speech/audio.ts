import {
  ProviderError,
  type AsyncJobSnapshot,
  type AsyncProviderAdapter,
} from '@/platform/kernel/provider';

import { prepareSeedAudioRequest, SEED_AUDIO_ENDPOINT } from './request';

/** No model/price/route rows are installed by this integration. Activation,
 * credentials, pricing and paid acceptance must be completed before routing jobs.
 * Synchronous generation is folded into the async lane's durable task ID. get()
 * never re-submits audio. A failed/ambiguous POST is not retried here; the lane
 * parks transient/network failures as DISPATCH_UNKNOWN_OUTCOME.
 */
type Receipt = { u: string; d: number; o: number; r: string };
const PREFIX = 'seed-audio.';

function validReceipt(value: unknown): value is Receipt {
  if (!value || typeof value !== 'object') return false;
  const v = value as Receipt;
  try {
    const url = new URL(v.u);
    return (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      typeof v.r === 'string' &&
      v.r.length > 0 &&
      Number.isFinite(v.d) &&
      v.d > 0 &&
      Number.isFinite(v.o) &&
      v.o > 0 &&
      v.o <= 120
    );
  } catch {
    return false;
  }
}

function snapshot(providerTaskId: string, receipt: Receipt): AsyncJobSnapshot {
  return {
    providerTaskId,
    status: 'completed',
    unsignedUrls: [receipt.u],
    costUsd: null, // Original duration is usage, not a provider-reported dollar cost.
    errorMessage: null,
    responseMeta: {
      model: 'seed-audio-1.0',
      durationSeconds: receipt.d,
      originalDurationSeconds: receipt.o,
      requestId: receipt.r,
      audioFormat: 'mp3',
    },
  };
}

function decode(id: string): Receipt {
  try {
    if (!id.startsWith(PREFIX) || id.length > 2000) throw new Error();
    const value: unknown = JSON.parse(
      Buffer.from(id.slice(PREFIX.length), 'base64url').toString('utf8')
    );
    if (validReceipt(value)) return value;
  } catch {
    /* Reject malformed receipts without contacting the provider. */
  }
  throw new ProviderError('invalid', 'byteplus-speech: invalid receipt');
}

export const byteplusSpeechAsync: AsyncProviderAdapter = {
  slug: 'byteplus-speech',
  webhookCapable: false,
  async create(request, opts) {
    const body = prepareSeedAudioRequest(request);
    if (!opts.apiKey?.trim())
      throw new ProviderError(
        'auth',
        'byteplus-speech: missing dedicated API key'
      );
    // A ModelArk base override must never receive the dedicated Speech key.
    if (opts.baseUrl)
      throw new ProviderError(
        'invalid',
        'byteplus-speech: base override is unsupported'
      );
    const requestId = globalThis.crypto.randomUUID();
    const response = await fetch(SEED_AUDIO_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Api-Key': opts.apiKey,
        'X-Api-Request-Id': requestId,
      },
      body: JSON.stringify(body),
      signal: opts.signal,
      redirect: 'error',
    });
    if (!response.ok) {
      const status = response.status;
      throw new ProviderError(
        status === 401 || status === 403 || status === 402
          ? 'auth'
          : status === 429 || status >= 500
            ? 'transient'
            : 'invalid',
        `byteplus-speech: HTTP ${status}`,
        status
      );
    }
    // Never echo provider bodies: they may contain input text or base64 audio.
    let value: Record<string, unknown>;
    try {
      value = await response.json();
    } catch {
      throw new ProviderError(
        'transient',
        'byteplus-speech: unknown synthesis outcome (non-JSON response)'
      );
    }
    // The documented success example omits code. Unknown business codes require
    // reconciliation even if the response also happens to contain a URL.
    if (value?.code !== undefined && value.code !== 0) {
      throw new ProviderError(
        'transient',
        'byteplus-speech: unrecognized business status'
      );
    }
    const receipt = {
      u: value?.url,
      d: value?.duration,
      o: value?.original_duration,
      r: requestId,
    };
    if (!validReceipt(receipt))
      throw new ProviderError(
        'transient',
        'byteplus-speech: unknown synthesis outcome (missing URL or usage)'
      );
    const id =
      PREFIX + Buffer.from(JSON.stringify(receipt)).toString('base64url');
    // provider_task_id participates in a btree index: never persist audio bytes or
    // an unbounded response. Oversized receipts must be reconciled, not regenerated.
    if (id.length > 2000)
      throw new ProviderError(
        'transient',
        'byteplus-speech: result receipt exceeds storage limit'
      );
    return snapshot(id, receipt);
  },
  async get(id) {
    return snapshot(id, decode(id));
  },
  async downloadContent(result, opts) {
    if (opts.index !== undefined && opts.index !== 0)
      throw new ProviderError(
        'invalid',
        'byteplus-speech: only output index 0 exists'
      );
    const receipt = decode(result.providerTaskId);
    // Signed result URL, valid for two hours; do not forward the API credential.
    const response = await fetch(receipt.u, {
      signal: opts.signal,
      redirect: 'error',
    });
    if (!response.ok)
      throw new ProviderError(
        'transient',
        `byteplus-speech: audio download HTTP ${response.status}`,
        response.status
      );
    return response;
  },
};
