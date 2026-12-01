/**
 * fal.ai queue client (ADR 0002 amendment 2026-07-23: fal is the primary —
 * and for now sole — media provider by owner decision).
 *
 * Mechanics: POST queue.fal.run/{model} -> {request_id, status_url,
 * response_url}; poll status (IN_QUEUE / IN_PROGRESS / COMPLETED); fetch the
 * result JSON from response_url. NO client idempotency key exists — callers
 * follow the kernel rule: an unknown-outcome submit is never blind-retried.
 * Outputs land on the public fal.media CDN with per-request-configurable
 * retention; we persist to R2 before settling regardless.
 */
import { ProviderError } from '@/platform/kernel/provider';
import { z } from 'zod';

const QUEUE_BASE = 'https://queue.fal.run';

const submitSchema = z.object({
  request_id: z.string(),
  status_url: z.string().url(),
  response_url: z.string().url(),
});

const statusSchema = z.object({
  status: z.string(), // IN_QUEUE | IN_PROGRESS | COMPLETED (defensively open)
});

export interface FalQueueTicket {
  requestId: string;
  statusUrl: string;
  responseUrl: string;
}

export function falHeaders(apiKey: string): Record<string, string> {
  return {
    Authorization: `Key ${apiKey}`,
    'Content-Type': 'application/json',
  };
}

export async function falThrowHttpError(
  response: Response,
  context: string
): Promise<never> {
  const body = await response.text().catch(() => '');
  /*
   * 1500 而不是 300 —— fal 的部分错误把**整个上游响应头转储**摆在前面,
   * 真正的原因在后面。2026-08-18 实测 Create Sound Effects 的失败原文:
   *
   *   Sound effect generation failed: headers: {'date': ..., 'server':
   *   'uvicorn', 'content-length': '243', 'content-type': ..., 'vary': ...,
   *   'access-control-allow-origin': '*', 'access-           ← 300 字砍在这
   *
   * 300 字全花在 headers 上,那 243 字节的 body(**真正的错误**)一个字都没留下。
   * 这一列是排障的唯一出口(见 #253),截断到看不见原因就等于没有。
   */
  const snippet = body.slice(0, 1500);
  if (response.status === 401 || response.status === 403) {
    throw new ProviderError(
      'auth',
      `fal ${context} ${response.status}: ${snippet}`,
      response.status
    );
  }
  if (response.status === 429 || response.status >= 500) {
    throw new ProviderError(
      'transient',
      `fal ${context} ${response.status}: ${snippet}`,
      response.status
    );
  }
  const kind = /moderat|flagged|policy|refus|nsfw/i.test(body)
    ? 'refused'
    : 'invalid';
  throw new ProviderError(
    kind,
    `fal ${context} ${response.status}: ${snippet}`,
    response.status
  );
}

export async function falSubmit(
  modelId: string,
  input: Record<string, unknown>,
  opts: { apiKey: string }
): Promise<FalQueueTicket> {
  const response = await fetch(`${QUEUE_BASE}/${modelId}`, {
    method: 'POST',
    headers: falHeaders(opts.apiKey),
    body: JSON.stringify(input),
  });
  if (!response.ok) await falThrowHttpError(response, 'submit');
  const parsed = submitSchema.safeParse(await response.json());
  if (!parsed.success) {
    throw new ProviderError(
      'invalid',
      `fal submit response shape: ${parsed.error.message.slice(0, 200)}`
    );
  }
  return {
    requestId: parsed.data.request_id,
    statusUrl: parsed.data.status_url,
    responseUrl: parsed.data.response_url,
  };
}

export type FalStatus = 'queued' | 'running' | 'completed' | 'failed';

/**
 * 失败详情:把 fal 那一单的响应体原样摘一段出来。
 *
 * 为什么需要它:`falStatus` 把所有非 COMPLETED 状态压成 `'failed'`,适配器再
 * 写死一句「fal reported a non-completed terminal status」——**供应商说了什么
 * 全丢了**。2026-08-17 上架 10 个视频端点时,三条路由接连 PROVIDER_FAILED,
 * 每一条都只能靠重读 OpenAPI 猜(猜中两条:条件必填;第三条 lip-sync 至今
 * 没猜出来)。一行错误详情能省掉整轮盲猜。
 *
 * 取不到就返回 null —— 诊断信息缺失不该把一次失败变成两次失败。
 */
export async function falFailureDetail(
  responseUrl: string,
  opts: { apiKey: string }
): Promise<string | null> {
  try {
    const response = await fetch(responseUrl, { headers: falHeaders(opts.apiKey) });
    const text = (await response.text()).trim();
    if (!text) return null;
    /*
     * 1500 —— 与 falThrowHttpError 同一个理由:fal 会把上游响应头整段转储在
     * 前面,400 字全花在 headers 上,真正的错误就看不见了(见那边的注释与实例)。
     * 「够定位就行」是对的,但 400 字**不够定位** —— 这是实测出来的。
     */
    return `fal ${response.status}: ${text.slice(0, 1500)}`;
  } catch {
    return null;
  }
}

export async function falStatus(
  statusUrl: string,
  opts: { apiKey: string }
): Promise<FalStatus> {
  const response = await fetch(statusUrl, {
    headers: falHeaders(opts.apiKey),
  });
  if (!response.ok) await falThrowHttpError(response, 'status');
  const parsed = statusSchema.safeParse(await response.json());
  if (!parsed.success) {
    throw new ProviderError('invalid', 'fal status response shape');
  }
  switch (parsed.data.status) {
    case 'IN_QUEUE':
      return 'queued';
    case 'IN_PROGRESS':
      return 'running';
    case 'COMPLETED':
      return 'completed';
    default:
      // Unknown status strings are treated as failure — the poll loop
      // surfaces them instead of spinning forever.
      return 'failed';
  }
}

export async function falResult<T>(
  responseUrl: string,
  opts: { apiKey: string },
  schema: z.ZodType<T>
): Promise<T> {
  const response = await fetch(responseUrl, {
    headers: falHeaders(opts.apiKey),
  });
  if (!response.ok) await falThrowHttpError(response, 'result');
  const parsed = schema.safeParse(await response.json());
  if (!parsed.success) {
    throw new ProviderError(
      'invalid',
      `fal result shape: ${parsed.error.message.slice(0, 200)}`
    );
  }
  return parsed.data;
}

/** In-step poll helper; interval/budget injectable for tests. */
export async function falAwaitCompletion(
  ticket: FalQueueTicket,
  opts: { apiKey: string; pollIntervalMs?: number; budgetMs?: number }
): Promise<FalStatus> {
  const interval = opts.pollIntervalMs ?? 2_000;
  const budget = opts.budgetMs ?? 150_000;
  const deadline = Date.now() + budget;
  for (;;) {
    const status = await falStatus(ticket.statusUrl, opts);
    if (status === 'completed' || status === 'failed') return status;
    if (Date.now() >= deadline) {
      throw new ProviderError(
        'transient',
        `fal request ${ticket.requestId} still ${status} after ${budget}ms`
      );
    }
    await new Promise((resolve) => setTimeout(resolve, interval));
  }
}
