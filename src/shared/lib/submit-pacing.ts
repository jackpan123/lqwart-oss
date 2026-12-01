/**
 * 客户端整批提交节流(LQW-103)。纯函数,不 import 任何 server-only 模块。
 *
 * 受理接口 `POST /api/forms/creations/{formId}` 对「同一用户 + 同一路径」
 * 有最小间隔(src/shared/lib/rate-limit.ts 的 buildKey 把 pathname 拼进键,
 * 即按 formId 分窗),窗口内一律回 `rate_limited` + `retryAfterMs`。
 * Camera Angle Control 勾 `Create all angles` 会把同一 formId 扇成十一单,
 * 一单接一单立刻发就只有第一单能受理。这里的规则:
 *
 * - 同一 formId 的相邻两次发出间隔 ≥ minIntervalMs,从上一次发出时刻算;
 * - 不同 formId 之间不等(多模型扇出不受影响);
 * - send 回 rate_limited 时,等 max(retryAfterMs, minIntervalMs) 后用同一条
 *   提交重试(调用方沿用同一个 Idempotency-Key),最多 maxRetries 次。
 *
 * 逐条串行、按入参顺序发出,返回值与入参一一对应。
 *
 * `stopOnFailure`(LQW-209,视频工作台):某单重试用尽仍没受理就停,后面的
 * 不发 —— 返回值只含已发出的那几单(最后一条是失败那单)。
 */

/**
 * 服务端默认间隔来自 JOBS_SUBMIT_MIN_INTERVAL_MS(默认 1000 ms,见
 * src/shared/lib/rate-limit.ts),前端读不到这个环境变量,取 1000 + 100 ms 余量。
 */
export const DEFAULT_SUBMIT_MIN_INTERVAL_MS = 1100;
export const DEFAULT_SUBMIT_MAX_RETRIES = 2;

export type PacedSendOutcome<R> =
  | { kind: 'accepted'; value: R }
  | { kind: 'rate_limited'; retryAfterMs?: number; value: R }
  /**
   * 瞬时错误(HTTP 5xx / 响应体非 JSON / fetch 抛错,LQW-177):与
   * rate_limited 共用 maxRetries,退避没有 retryAfterMs 时取
   * max(minIntervalMs, 1500ms × 第几次重试)。
   */
  | { kind: 'retryable'; retryAfterMs?: number; value: R }
  | { kind: 'failed'; value: R };

export interface SubmitPacingOptions {
  minIntervalMs?: number;
  maxRetries?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** 某单最终没受理(failed / 重试用尽)即停止后续提交。缺省 false。 */
  stopOnFailure?: boolean;
}

const realSleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function runPacedSubmissions<S extends { formId: string }, R>(
  submissions: readonly S[],
  send: (submission: S, attempt: number) => Promise<PacedSendOutcome<R>>,
  options: SubmitPacingOptions = {}
): Promise<R[]> {
  const minIntervalMs = options.minIntervalMs ?? DEFAULT_SUBMIT_MIN_INTERVAL_MS;
  const maxRetries = options.maxRetries ?? DEFAULT_SUBMIT_MAX_RETRIES;
  const now = options.now ?? (() => Date.now());
  const sleep = options.sleep ?? realSleep;

  const lastSentAt = new Map<string, number>();
  const results: R[] = [];

  for (const submission of submissions) {
    let notBefore = 0;
    let accepted = false;
    for (let attempt = 0; ; attempt += 1) {
      const last = lastSentAt.get(submission.formId);
      const earliest = Math.max(
        notBefore,
        last === undefined ? 0 : last + minIntervalMs
      );
      const wait = earliest - now();
      if (wait > 0) await sleep(wait);

      lastSentAt.set(submission.formId, now());
      const outcome = await send(submission, attempt);
      if (
        (outcome.kind === 'rate_limited' || outcome.kind === 'retryable') &&
        attempt < maxRetries
      ) {
        const backoff =
          outcome.kind === 'rate_limited'
            ? Math.max(outcome.retryAfterMs ?? 0, minIntervalMs)
            : Math.max(
                minIntervalMs,
                outcome.retryAfterMs ?? 1500 * (attempt + 1)
              );
        notBefore = now() + backoff;
        continue;
      }
      results.push(outcome.value);
      accepted = outcome.kind === 'accepted';
      break;
    }
    if (options.stopOnFailure && !accepted) break;
  }
  return results;
}
