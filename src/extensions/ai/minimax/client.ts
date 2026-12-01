/**
 * MiniMax 官方 API 公共层(2026-10-17 官方文档取证)。
 *
 * 两套错误形态都要映射进 ProviderError 四分类:
 *
 * 1. HTTP 层(v2 视频接口是 OpenAI 形错误,HTTP 状态即真实错误码):
 *      401 authorized_error / 402 insufficient_balance_error(1008)
 *      422 unprocessable_entity_error —— 文档钉死为「输入含敏感内容」(1026)
 *      429 rate_limit_error(1002)/ 529 overloaded / 5xx server_error
 *      (docs/api-reference/video-generation-v2-create 的 Err4xx/5xx 样例)
 *
 * 2. 业务层(v1 语音接口 HTTP 200 + base_resp.status_code ≠ 0):
 *      docs/api-reference/errorcode 全表映射 ——
 *      auth:      1004 鉴权失败 / 2049 invalid API Key / 1008 余额不足
 *      transient: 1000 未知 / 1001 超时 / 1002 RPM / 1024 内部 / 1033 系统
 *                 / 1039 TPM / 2045 增速限制 / 2056 用量窗口超限(5h 窗口,
 *                 重试也救不回,但四分类里没有 quota 类,只能 transient)
 *      refused:   1026 输入敏感 / 1027 输出敏感(终态,禁止 route-hopping)
 *      invalid:   1042 不可见字符 / 1043 ASR 校验失败 / 1044 参考音频校验
 *                 / 2013 参数 / 20132 样本或 voice_id / 2037 时长 / 2038
 *                 / 2039 voice_id 重复 / 2042 无权使用 / 2048 prompt 音频过长
 *                 / 2054 voice id not exist(2026-10-17 实测:坏 voice_id
 *                 走 HTTP 200 + base_resp,不进 HTTP 错误层)
 *      未列名码 → invalid(终态退款,money-safe;transient 会 park 成
 *      DISPATCH_UNKNOWN_OUTCOME 不退款,对终态错误更糟)。
 *
 * 同步接口的异步车道折叠:lane 在 create() 后只持久化 providerTaskId,续查
 * 全走 get(providerTaskId)(lanes.ts runAsyncDispatch 只取 task id)。所以
 * 同步 API(t2a/clone/design)的最终快照必须能从 providerTaskId 重建 ——
 * 小结果(URL/音色 id/用量)base64url 折叠进 `t2a.`/`vc.`/`vd.` 前缀的
 * task id;视频是真异步,`v2.` 前缀包官方 task_id。
 * provider_task_id 上有 uq_job_attempt_provider_task  btree 唯一索引
 * (schema.postgres.ts:879),折叠体必须保持在小几百字节 —— 这就是
 * voice-design 的 hex 音频不能走这条路的原因(见 videos.ts/audio.ts 注)。
 */
import {
  ProviderError,
  type ProviderOpts,
} from '@/platform/kernel/provider';

/** 海外默认基址;国内 https://api.minimaxi.com 经 MINIMAX_BASE_URL 换区。 */
export const MINIMAX_DEFAULT_BASE_URL = 'https://api.minimax.io';

export function minimaxBase(opts: ProviderOpts): string {
  return (opts.baseUrl ?? MINIMAX_DEFAULT_BASE_URL).replace(/\/+$/, '');
}

export function minimaxJsonHeaders(apiKey: string): Record<string, string> {
  return {
    'content-type': 'application/json',
    authorization: `Bearer ${apiKey}`,
  };
}

/** HTTP 层错误 → 四分类(v1/v2 通用;422 按 v2 文档钉为内容拒稿)。 */
export function minimaxHttpError(status: number, message: string): ProviderError {
  if (status === 401 || status === 403 || status === 402) {
    return new ProviderError('auth', message, status);
  }
  if (status === 422) {
    return new ProviderError('refused', message, status);
  }
  if (status === 429 || status === 529 || status >= 500) {
    return new ProviderError('transient', message, status);
  }
  return new ProviderError('invalid', message, status);
}

/** v1 业务层 base_resp.status_code → 四分类(表见头注)。 */
export function minimaxApiError(statusCode: number, message: string): ProviderError {
  if (statusCode === 1004 || statusCode === 2049 || statusCode === 1008) {
    return new ProviderError('auth', message);
  }
  if (statusCode === 1026 || statusCode === 1027) {
    return new ProviderError('refused', message);
  }
  if (
    statusCode === 1000 ||
    statusCode === 1001 ||
    statusCode === 1002 ||
    statusCode === 1024 ||
    statusCode === 1033 ||
    statusCode === 1039 ||
    statusCode === 2045 ||
    statusCode === 2056
  ) {
    return new ProviderError('transient', message);
  }
  return new ProviderError('invalid', message);
}

/** v1 响应统一闸:HTTP 错误先走,再查 base_resp。返回解析后的 body。 */
export async function minimaxV1Json(
  response: Response,
  what: string
): Promise<Record<string, unknown>> {
  const text = await response.text().catch(() => '');
  if (!response.ok) {
    throw minimaxHttpError(
      response.status,
      `minimax: ${what} HTTP ${response.status} ${text.slice(0, 300)}`
    );
  }
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new ProviderError(
      'invalid',
      `minimax: ${what} non-JSON body ${text.slice(0, 200)}`
    );
  }
  const baseResp = body.base_resp as
    | { status_code?: number; status_msg?: string }
    | undefined;
  const code = baseResp?.status_code ?? 0;
  if (code !== 0) {
    throw minimaxApiError(
      code,
      `minimax: ${what} status_code=${code} ${baseResp?.status_msg ?? ''}`.trim()
    );
  }
  return body;
}

// ---------------------------------------------------------------------------
// providerTaskId 折叠(见头注)。视频任务:`v2.<task_id>`;同步结果:
// `<kind>.<base64url(JSON)>`,kind ∈ t2a / vc / vd。
// ---------------------------------------------------------------------------

export type MinimaxInlineKind = 't2a' | 'vc' | 'vd';

export function encodeVideoTaskId(taskId: string): string {
  return `v2.${taskId}`;
}

export function decodeVideoTaskId(providerTaskId: string): string | null {
  return providerTaskId.startsWith('v2.') ? providerTaskId.slice(3) : null;
}

export function encodeInlineTask(
  kind: MinimaxInlineKind,
  payload: Record<string, unknown>
): string {
  return `${kind}.${Buffer.from(JSON.stringify(payload), 'utf8').toString(
    'base64url'
  )}`;
}

export function decodeInlineTask(
  providerTaskId: string
): { kind: MinimaxInlineKind; payload: Record<string, unknown> } | null {
  const dot = providerTaskId.indexOf('.');
  if (dot <= 0) return null;
  const kind = providerTaskId.slice(0, dot);
  if (kind !== 't2a' && kind !== 'vc' && kind !== 'vd') return null;
  try {
    const payload = JSON.parse(
      Buffer.from(providerTaskId.slice(dot + 1), 'base64url').toString('utf8')
    ) as Record<string, unknown>;
    return { kind, payload };
  } catch {
    return null;
  }
}

/** 音色 id 生成:官方规则 [8,256]、字母开头、仅字母数字 - _、不以 -/_ 结尾。 */
export function generateVoiceId(prefix: 'lqwc' | 'lqwd'): string {
  return `${prefix}${globalThis.crypto.randomUUID().replace(/-/g, '')}`;
}
