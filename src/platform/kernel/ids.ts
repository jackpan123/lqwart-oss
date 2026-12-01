/**
 * Deterministic kernel identities (ADR 0002 §2.2).
 *
 * - Workflow instance ids double as dispatch dedup: `create()` with an
 *   existing id fails, which the relay treats as "already enqueued".
 * - R2 output keys are deterministic PER ATTEMPT so replays overwrite
 *   idempotently and concurrent retries never hammer one key (R2 allows
 *   ~1 write/sec per key).
 */

// Dashes, not colons: Workflows rejects ':' in instance ids
// ((instance.invalid_id) — the same charset restriction BullMQ had).
export const workflowInstanceId = (jobId: string, attempt: number): string =>
  `job-${jobId}-a${attempt}`;

// Cloud Tasks task id 合法字符集(字母/数字/连字符/下划线,≤500)。
const TASK_ID_RE = /^[A-Za-z0-9_-]{1,500}$/;

/**
 * 确定性派发 task id:`<attemptId>-g<generation>`(ADR 0005 §3.2 表)。
 * attemptId 是 uuidv4(字符集 [0-9a-f-]),后缀 -g<n> 不会与之混淆;
 * 越界输入抛错而不是静默改写——改写可能造成两个 attempt 撞名。
 * `job_attempt.task_name` 存的就是这个短 id(不存 projects/... 资源全名):
 * 队列可搬迁、供应商可换,派生函数才是契约。W1-A 起由受理事务写入,
 * 重驱时随 dispatch_generation 递增换新名(tombstone 窗口的原因)。
 */
export function dispatchTaskId(attemptId: string, generation: number): string {
  if (!Number.isInteger(generation) || generation < 0) {
    throw new Error(
      `dispatchTaskId: generation must be a non-negative integer, got ${generation}`
    );
  }
  const taskId = `${attemptId}-g${generation}`;
  if (!TASK_ID_RE.test(taskId)) {
    throw new Error(
      `dispatchTaskId: '${taskId}' is not a valid Cloud Tasks task id ` +
        '(allowed: [A-Za-z0-9_-], length <= 500)'
    );
  }
  return taskId;
}

/**
 * 视频/轮询续查 task 的确定性 id:同一 (attempt, generation, 第 n 次续查)
 * 恒同名 —— 两个执行体重复安排同一次续查时,Cloud Tasks 按名去重
 * (ALREADY_EXISTS 按已安排处理,与 dispatch task 同款幂等姿态)。
 */
export function pollTaskId(
  attemptId: string,
  generation: number,
  poll: number
): string {
  if (!Number.isInteger(poll) || poll < 1) {
    throw new Error(`pollTaskId: poll must be a positive integer, got ${poll}`);
  }
  return `${dispatchTaskId(attemptId, generation)}-p${poll}`;
}

export const outputR2Key = (
  jobId: string,
  attempt: number,
  index: number,
  ext: string
): string => `gen/${jobId}/a${attempt}/o${index}.${ext}`;

/** Stable stringify (sorted keys, recursively) for request hashing. */
export function stableStringify(value: unknown): string {
  return JSON.stringify(sortValue(value));
}

function sortValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortValue);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => [k, sortValue(v)])
    );
  }
  return value;
}

/** SHA-256 hex of the canonical request — same key + different hash => 409. */
export async function requestHash(input: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(stableStringify(input));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
