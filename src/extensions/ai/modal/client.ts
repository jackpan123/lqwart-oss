/**
 * Modal ComfyUI HTTP client(蓝图 05-13 B.4 的 Lane2 通道;fal/queue.ts
 * 同型:fetch+zod 纯客户端,无运行时耦合)。
 *
 * 服务端是我方部署的 Modal app(workflows/{slug}/modal_app.py),契约:
 *   POST {base}/v1/jobs {slug, input}        -> 202 {call_id}(spawn 即返,
 *     绝不同步等 GPU 冷启 —— 冷启会击穿同步 HTTP 预算,05-13 B.4①)
 *   GET  {base}/v1/jobs/{call_id}            -> {status, outputs?, error?}
 *   GET  {base}/v1/jobs/{call_id}/content?index=n -> 产物 bytes
 * 全部经 Modal proxy auth:请求必须带 Modal-Key / Modal-Secret 双头。
 * base URL 是部署产物(env MODAL_BASE_URL),由车道经 opts.baseUrl 注入。
 *
 * 与 fal 的一处刻意偏离:fetch 网络层异常(TypeError)在此包成
 * ProviderError('transient')—— poll 车道对非 ProviderError 会直接 park
 * RECONCILING,Modal 代理冷启抖动不应一击就交收养;create 路径的
 * transient 仍被车道按结局未知 park,语义不变。
 */
import { ProviderError } from '@/platform/kernel/provider';
import { z } from 'zod';

const submitSchema = z.object({
  call_id: z.string().min(1),
});

const statusSchema = z.object({
  status: z.string(), // pending | completed | failed(defensively open)
  outputs: z
    .array(
      z.object({
        index: z.number().int().nonnegative(),
        content_type: z.string().optional(),
        url: z.string().optional(), // informational; download URLs 由客户端从 base 派生
      })
    )
    .optional(),
  error: z
    .object({
      kind: z.string().optional(),
      message: z.string().optional(),
    })
    .optional(),
  receipt: z.record(z.string(), z.unknown()).optional(),
});

export type ModalJobStatus = z.infer<typeof statusSchema>;

/**
 * apiKeyFor('modal') 合成的 "token-id:token-secret" 单串(既有 apiKey
 * 签名装不下双头)拆回 Modal proxy auth 两头;token id(wk-…)不含冒号,
 * 按首个 ':' 切分。
 */
export function modalHeaders(apiKey: string): Record<string, string> {
  const idx = apiKey.indexOf(':');
  if (idx <= 0 || idx === apiKey.length - 1) {
    throw new ProviderError(
      'auth',
      'malformed modal credential (expected "<token-id>:<token-secret>")'
    );
  }
  return {
    'Modal-Key': apiKey.slice(0, idx),
    'Modal-Secret': apiKey.slice(idx + 1),
    'Content-Type': 'application/json',
  };
}

export const normalizeBaseUrl = (baseUrl: string): string =>
  baseUrl.replace(/\/+$/, '');

/**
 * app-per-slug 基址路由(09-03 B.1:每 workflow slug 一个 Modal app,
 * 各有独立域名)。MODAL_BASE_URL 支持 `{slug}` 占位符,如
 *   https://{workspace}--comfy-{slug}-api.modal.run
 * 展开为具体 app 基址;不含占位符则原样(单 app / PoC 兼容)。
 */
export const resolveBaseUrl = (baseUrl: string, slug: string): string =>
  normalizeBaseUrl(baseUrl.replaceAll('{slug}', slug));

/**
 * providerTaskId 打包 slug(fal `appRoot::requestId` 先例):get/download
 * 侧没有 request 上下文,基址模板展开所需的 slug 从任务 id 自携。
 * 旧格式(无 `::`,sdxl PoC 落库)解出空 slug —— 配单值 env 自洽。
 */
export const encodeModalTaskId = (slug: string, callId: string): string =>
  `${slug}::${callId}`;

export const decodeModalTaskId = (
  providerTaskId: string
): { slug: string; callId: string } => {
  const idx = providerTaskId.indexOf('::');
  if (idx < 0) return { slug: '', callId: providerTaskId };
  return {
    slug: providerTaskId.slice(0, idx),
    callId: providerTaskId.slice(idx + 2),
  };
};

export async function modalThrowHttpError(
  response: Response,
  context: string
): Promise<never> {
  const body = await response.text().catch(() => '');
  const snippet = body.slice(0, 300);
  if (response.status === 401 || response.status === 403) {
    // proxy auth 拒绝:key/secret 错或过期 —— page the operator,不重试。
    throw new ProviderError(
      'auth',
      `modal ${context} ${response.status}: ${snippet}`,
      response.status
    );
  }
  if (response.status === 429 || response.status >= 500) {
    throw new ProviderError(
      'transient',
      `modal ${context} ${response.status}: ${snippet}`,
      response.status
    );
  }
  const kind = /moderat|flagged|policy|refus|nsfw/i.test(body)
    ? 'refused'
    : 'invalid';
  throw new ProviderError(
    kind,
    `modal ${context} ${response.status}: ${snippet}`,
    response.status
  );
}

/** fetch 网络层异常 → transient(文件头注释的偏离点)。 */
export async function modalFetch(
  url: string,
  init: RequestInit,
  context: string
): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (error) {
    throw new ProviderError(
      'transient',
      `modal ${context} network error: ${String(error).slice(0, 200)}`
    );
  }
}

export async function modalSubmit(
  baseUrl: string,
  input: { slug: string; input: Record<string, unknown> },
  opts: { apiKey: string }
): Promise<{ callId: string }> {
  const response = await modalFetch(
    `${baseUrl}/v1/jobs`,
    {
      method: 'POST',
      headers: modalHeaders(opts.apiKey),
      body: JSON.stringify(input),
    },
    'submit'
  );
  if (!response.ok) await modalThrowHttpError(response, 'submit');
  const parsed = submitSchema.safeParse(await response.json());
  if (!parsed.success) {
    throw new ProviderError(
      'invalid',
      `modal submit response shape: ${parsed.error.message.slice(0, 200)}`
    );
  }
  return { callId: parsed.data.call_id };
}

export async function modalStatus(
  baseUrl: string,
  callId: string,
  opts: { apiKey: string }
): Promise<ModalJobStatus> {
  const response = await modalFetch(
    `${baseUrl}/v1/jobs/${encodeURIComponent(callId)}`,
    { headers: modalHeaders(opts.apiKey) },
    'status'
  );
  if (!response.ok) await modalThrowHttpError(response, 'status');
  const parsed = statusSchema.safeParse(await response.json());
  if (!parsed.success) {
    throw new ProviderError(
      'invalid',
      `modal status response shape: ${parsed.error.message.slice(0, 200)}`
    );
  }
  return parsed.data;
}

export const contentUrlFor = (
  baseUrl: string,
  callId: string,
  index: number
): string =>
  `${baseUrl}/v1/jobs/${encodeURIComponent(callId)}/content?index=${index}`;
