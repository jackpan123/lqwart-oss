/**
 * 可灵官方 API 传输层:两族协议(2026-10-16 官方文档取证;鉴权 2026-10-17
 * 真实密钥实测校准)。
 *
 * **鉴权**:单 API Key 直连 `Authorization: Bearer <key>`(新控制台口径,
 * 官方 quick-start:Bearer 后放控制台发放的 API Key;2026-10-17 以
 * api-key-kling- 前缀真实 key 实测 api-singapore 通过)。旧文档的 AK/SK 双头
 * HS256 JWT 已不再是新发密钥形态,适配器不再签名。
 *
 * **经典族(v1)** —— `/v1/...` 路径(text2video / image2video / motion-control
 * / lip-sync / avatar/image2video / images/generations):
 *   创建:POST {base}/{path}     → data.task_id + data.task_status
 *   查询:GET  {base}/{path}/{id} → data.task_status ∈
 *        submitted|processing|succeed|failed,产物在
 *        data.task_result.videos[].url / data.task_result.images[].url
 *
 * **新版族(v2)** —— 3.0 代「全面升级」端点(/text-to-video/kling-3.0、
 * /image-to-video/kling-3.0、/text-to-video|image-to-video/kling-3.0-turbo、
 * /omni-video/kling-3.0-omni、/motion-control/kling-3.0):
 *   创建:POST {base}/{path}  → data.id + data.status
 *   查询:GET  {base}/tasks?task_ids={id} → data[].status ∈
 *        submitted|processing|succeeded|failed(注意是 succeeded,
 *        与经典族的 succeed 不同),产物在 data[].outputs[]
 *        ({type: video|image, url, duration}),**带内账单**
 *        data[].billing[](实测 2026-10-17:charge_type/amount/package_type
 *        积分扣减,未见 currency;仅当报 USD 时回填 costUsd)。
 *
 * 错误:HTTP 层映射四分类(同 seedream 样板);业务层 code !== 0 同样按
 * HTTP 状态归类(可灵失败响应同时带 HTTP 4xx/5xx 与非零 code,双保险)。
 *
 * providerTaskId 编码:get() 需要知道回哪个族、哪个路径轮询,编码为
 * `v1|<path>|<taskId>` / `v2||<taskId>`(v2 统一走 /tasks,不需要路径)。
 */
import { z } from 'zod';

import {
  ProviderError,
  type ProviderOpts,
  type VideoJobStatus,
} from '@/platform/kernel/provider';

/** 国际站默认基址(官方 image2video curl 示例);国内换 KLING_BASE_URL。 */
const DEFAULT_BASE_URL = 'https://api-singapore.klingai.com';

/**
 * 单 API Key Bearer 头。空 key 在触网前报 auth(与旧 composite 校验同语义:
 * 缺凭据 = 计费/密钥问题,不进队列)。
 */
function klingAuthorization(apiKey: string): string {
  const key = apiKey.trim();
  if (!key) {
    throw new ProviderError('auth', 'kling: KLING_API_KEY is empty');
  }
  return `Bearer ${key}`;
}

export function klingBaseUrl(baseUrl: string | undefined): string {
  return (baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
}

export function klingMappedError(status: number, message: string): ProviderError {
  if (status === 401 || status === 403) {
    return new ProviderError('auth', message, status);
  }
  if (status === 429 || status >= 500) {
    return new ProviderError('transient', message, status);
  }
  return new ProviderError('invalid', message, status);
}

function envelope<T extends z.ZodTypeAny>(data: T) {
  return z.object({
    code: z.number(),
    message: z.string().optional(),
    request_id: z.string().optional(),
    data,
  });
}

/** POST JSON + 可灵信封校验(code !== 0 即失败)。 */
export async function klingPost<T extends z.ZodTypeAny>(
  base: string,
  path: string,
  body: unknown,
  dataSchema: T,
  opts: ProviderOpts
): Promise<z.infer<T>> {
  const response = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: klingAuthorization(opts.apiKey),
    },
    body: JSON.stringify(body),
    signal: opts.signal,
  });
  return parseEnvelope(response, dataSchema, `POST ${path}`);
}

export async function klingGet<T extends z.ZodTypeAny>(
  base: string,
  pathWithQuery: string,
  dataSchema: T,
  opts: ProviderOpts
): Promise<z.infer<T>> {
  const response = await fetch(`${base}${pathWithQuery}`, {
    headers: { authorization: klingAuthorization(opts.apiKey) },
    signal: opts.signal,
  });
  return parseEnvelope(response, dataSchema, `GET ${pathWithQuery}`);
}

async function parseEnvelope<T extends z.ZodTypeAny>(
  response: Response,
  dataSchema: T,
  what: string
): Promise<z.infer<T>> {
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    // 实测校准(2026-10-17 真实 key):余额不足官方以 HTTP 429 + code 1102
    // ("Account balance not enough")返回 —— 这是计费问题,按契约归 auth
    // (终态语义,重试不解决余额),不能落入 429 → transient 被重试。
    let code: number | undefined;
    try {
      code = (JSON.parse(text) as { code?: unknown }).code as
        | number
        | undefined;
    } catch {
      // 非 JSON 错误体,按 HTTP 状态归类。
    }
    if (code === 1102) {
      throw new ProviderError(
        'auth',
        `kling: ${what} billing code=1102 ${text.slice(0, 300)}`,
        response.status
      );
    }
    throw klingMappedError(
      response.status,
      `kling: ${what} ${response.status} ${text.slice(0, 300)}`
    );
  }
  const payload = envelope(dataSchema).safeParse(await response.json());
  if (!payload.success) {
    throw new ProviderError(
      'invalid',
      `kling: ${what} unparsable response ${payload.error.issues[0]?.path.join('.') ?? ''}`
    );
  }
  // 泛型 T 过不了 zod 输出映射类型的键过滤,这里按信封形状显式收窄。
  const parsed = payload.data as {
    code: number;
    message?: string | undefined;
    request_id?: string | undefined;
    data: z.infer<T>;
  };
  if (parsed.code !== 0) {
    // 业务错误码(HTTP 200 但 code 非 0)。已取证值域(2026-10-17 实测):
    //   1002 @401 鉴权失败(HTTP 层已归 auth,这里兜底);1102 @429 余额不足
    //   (上面已摘出归 auth);1203 @404 模型已下线(归 invalid)。
    // 其余 code 未逐项取证,保守按 invalid 终态(不重试、不跳路),message
    // 原样带出供排障。
    throw new ProviderError(
      'invalid',
      `kling: ${what} code=${parsed.code} ${parsed.message ?? ''}`.trim()
    );
  }
  return parsed.data;
}

// ---------------------------------------------------------------------------
// 经典族(v1)schema
// ---------------------------------------------------------------------------

export const v1CreateSchema = z.object({
  task_id: z.string(),
  task_status: z.string(),
});

const v1Video = z.object({
  id: z.string().optional(),
  url: z.string(),
  duration: z.string().optional(),
});
const v1Image = z.object({
  index: z.number().optional(),
  url: z.string(),
});

export const v1TaskSchema = z.object({
  task_id: z.string(),
  task_status: z.string(),
  task_status_msg: z.string().nullish(),
  final_unit_deduction: z.string().nullish(),
  final_balance_deduction: z
    .object({ quota: z.string().nullish(), list_price: z.string().nullish() })
    .nullish(),
  task_result: z
    .object({
      videos: z.array(v1Video).nullish(),
      images: z.array(v1Image).nullish(),
    })
    .nullish(),
});
export type KlingV1Task = z.infer<typeof v1TaskSchema>;

// ---------------------------------------------------------------------------
// 新版族(v2)schema —— 统一 /tasks 查询
// ---------------------------------------------------------------------------

export const v2CreateSchema = z.object({
  id: z.string(),
  status: z.string(),
});

const v2Output = z.object({
  type: z.string(),
  url: z.string().nullish(),
  duration: z.string().nullish(),
});
const v2Billing = z.object({
  charge_type: z.string().nullish(),
  amount: z.string().nullish(),
  currency: z.string().nullish(),
  list_price: z.string().nullish(),
});

export const v2TaskSchema = z.object({
  id: z.string(),
  status: z.string(),
  message: z.string().nullish(),
  outputs: z.array(v2Output).nullish(),
  billing: z.array(v2Billing).nullish(),
});
export const v2TaskListSchema = z.array(v2TaskSchema);
export type KlingV2Task = z.infer<typeof v2TaskSchema>;

// ---------------------------------------------------------------------------
// 状态与任务 id 编解码
// ---------------------------------------------------------------------------

/** 经典族:succeed(无 d);新版族:succeeded。两族其余状态同名。 */
export function klingStatus(raw: string): VideoJobStatus {
  switch (raw) {
    case 'submitted':
      return 'pending';
    case 'processing':
      return 'in_progress';
    case 'succeed':
    case 'succeeded':
      return 'completed';
    case 'failed':
      return 'failed';
    default:
      return 'in_progress';
  }
}

export function encodeKlingTaskId(
  family: 'v1' | 'v2',
  path: string,
  taskId: string
): string {
  return `${family}|${path}|${taskId}`;
}

export function decodeKlingTaskId(providerTaskId: string): {
  family: 'v1' | 'v2';
  path: string;
  taskId: string;
} {
  const first = providerTaskId.indexOf('|');
  const last = providerTaskId.lastIndexOf('|');
  const family = providerTaskId.slice(0, first);
  if (
    first <= 0 ||
    last <= first ||
    (family !== 'v1' && family !== 'v2') ||
    (family === 'v1' && last === first + 1)
  ) {
    throw new ProviderError(
      'invalid',
      `kling: malformed providerTaskId ${providerTaskId.slice(0, 80)}`
    );
  }
  return {
    family,
    path: providerTaskId.slice(first + 1, last),
    taskId: providerTaskId.slice(last + 1),
  };
}

/**
 * 带内成本:仅新版族 /tasks 的 billing[] 且 currency=USD 时回填(官方文档示例
 * currency 枚举 CNY|USD);CNY 不在适配器里换汇(汇率口径是计价层的事),
 * 经典族只有人民币额度扣减字段,恒 null。
 */
export function klingCostUsd(task: KlingV2Task): number | null {
  let total = 0;
  let seen = false;
  for (const entry of task.billing ?? []) {
    if (entry.currency !== 'USD' || !entry.amount) continue;
    const amount = Number.parseFloat(entry.amount);
    if (Number.isFinite(amount)) {
      total += amount;
      seen = true;
    }
  }
  return seen ? total : null;
}
