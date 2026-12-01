/**
 * Stub provider adapters (ADR 0002 §5, stage S11 re-validation suite).
 *
 * Everything the suite needs from a provider — synthetic latency, fault
 * injection, an authoritative post-crash answer — without leaving the
 * worker. Two rules make the reconciler drills work:
 *
 * 1. STATELESS: behavior is encoded in the prompt (images) or in the
 *    provider task id (videos), never in memory. Any isolate — the
 *    workflow instance, a later reconciler cron, a different deploy — asks
 *    the same question and gets the same answer.
 * 2. Directive syntax rides the prompt: `delay:<ms>`, `fail:<kind>`,
 *    `fail-until:<epochMs>`, `outcome:<completed|failed>`. Unknown text is
 *    ignored, so ordinary smoke prompts behave as instant successes.
 */
import {
  ProviderError,
  type AsyncDispatchRequest,
  type AsyncJobSnapshot,
  type AsyncProviderAdapter,
  type ImageDispatchRequest,
  type ImageDispatchResult,
  type ImageProviderAdapter,
  type ProviderErrorKind,
} from '@/platform/kernel/provider';

/** 1x1 transparent PNG — the smallest real bytes worth persisting. */
const PIXEL_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

// Explicit ArrayBuffer backing: under the app's DOM lib a plain
// Uint8Array<ArrayBufferLike> is not assignable to BodyInit (the S7
// crypto.subtle lesson, same class).
export function pixelBytes(): Uint8Array<ArrayBuffer> {
  const raw = atob(PIXEL_PNG_BASE64);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

export interface StubDirectives {
  delayMs: number;
  failKind: ProviderErrorKind | null;
  failUntilMs: number | null;
  outcome: 'completed' | 'failed';
}

export function parseDirectives(prompt: string): StubDirectives {
  const pick = (name: string): string | null => {
    const match = prompt.match(new RegExp(`${name}:([\\w-]+)`));
    return match ? match[1] : null;
  };
  const failKind = pick('fail');
  const failUntil = pick('fail-until');
  return {
    delayMs: Number(pick('delay') ?? 0) || 0,
    failKind:
      failKind && ['transient', 'auth', 'refused', 'invalid'].includes(failKind)
        ? (failKind as ProviderErrorKind)
        : null,
    failUntilMs: failUntil ? Number(failUntil) || null : null,
    outcome: pick('outcome') === 'failed' ? 'failed' : 'completed',
  };
}

const sleep = (ms: number) =>
  ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : undefined;

export const stubImages: ImageProviderAdapter = {
  slug: 'stub',
  async generate(request: ImageDispatchRequest): Promise<ImageDispatchResult> {
    const directives = parseDirectives(request.prompt);
    if (directives.failKind) {
      throw new ProviderError(directives.failKind, 'stub directed failure');
    }
    if (directives.failUntilMs && Date.now() < directives.failUntilMs) {
      throw new ProviderError(
        'transient',
        `stub failing until ${directives.failUntilMs}`
      );
    }
    await sleep(directives.delayMs);
    const bytes = pixelBytes();
    return {
      images: Array.from({ length: request.n ?? 1 }, () => ({
        bytes,
        contentType: 'image/png',
        ext: 'png',
      })),
      costUsd: 0,
      providerTaskId: null,
      responseMeta: {
        stub: true,
        appliedDelayMs: directives.delayMs,
        // 回显收到的输入图 —— 这是「图生图链路真的通了」的唯一可断言证据,
        // 且不需要任何真实供应商密钥。断言点见 tests/kernel 的图像车道用例。
        receivedImageUrls: request.imageUrls ?? [],
        receivedN: request.n ?? 1,
      },
    };
  },
};

/**
 * Video task ids carry the full lifecycle: `stub::<createdAtMs>::<delayMs>::
 * <outcome>::<nonce>`. `get()` derives the status from the clock, so a task
 * "completes" on schedule even if every isolate that knew about it died —
 * exactly the property the CF-R5 engine-loss drill leans on. The nonce
 * exists because at 20 accepts/s two tasks created in the same millisecond
 * collided on the kernel's UNIQUE(provider_route, provider_task_id) — a
 * live CF-R5 catch (21 jobs FAILED(PROVIDER_INVALID), holds released;
 * kernel correct, harness id not unique).
 */
export function parseStubTaskId(
  providerTaskId: string
): {
  createdAtMs: number;
  delayMs: number;
  outcome: 'completed' | 'failed';
} | null {
  const parts = providerTaskId.split('::');
  if (parts.length < 4 || parts[0] !== 'stub') return null;
  const createdAtMs = Number(parts[1]);
  const delayMs = Number(parts[2]);
  if (!Number.isFinite(createdAtMs) || !Number.isFinite(delayMs)) return null;
  return {
    createdAtMs,
    delayMs,
    outcome: parts[3] === 'failed' ? 'failed' : 'completed',
  };
}

function snapshotFor(providerTaskId: string): AsyncJobSnapshot {
  const task = parseStubTaskId(providerTaskId);
  if (!task) {
    throw new ProviderError('invalid', `not a stub task id: ${providerTaskId}`);
  }
  const done = Date.now() >= task.createdAtMs + task.delayMs;
  return {
    providerTaskId,
    status: done ? task.outcome : 'in_progress',
    unsignedUrls: done && task.outcome === 'completed' ? ['stub://clip'] : [],
    costUsd: 0,
    errorMessage:
      done && task.outcome === 'failed' ? 'stub directed failure' : null,
  };
}

export const stubVideos: AsyncProviderAdapter = {
  slug: 'stub',
  webhookCapable: false,
  async create(request: AsyncDispatchRequest): Promise<AsyncJobSnapshot> {
    const directives = parseDirectives(request.prompt);
    if (directives.failKind) {
      throw new ProviderError(directives.failKind, 'stub directed failure');
    }
    const providerTaskId = `stub::${Date.now()}::${directives.delayMs}::${directives.outcome}::${crypto.randomUUID().slice(0, 8)}`;
    return {
      providerTaskId,
      status: 'pending',
      unsignedUrls: [],
      costUsd: 0,
      errorMessage: null,
    };
  },
  async get(providerTaskId: string): Promise<AsyncJobSnapshot> {
    return snapshotFor(providerTaskId);
  },
  async downloadContent(snapshot: AsyncJobSnapshot): Promise<Response> {
    if (snapshot.status !== 'completed') {
      throw new ProviderError('invalid', 'stub task has no content yet');
    }
    return new Response(pixelBytes(), {
      headers: { 'content-type': 'video/mp4' },
    });
  },
};
