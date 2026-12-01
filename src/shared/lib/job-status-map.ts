/**
 * kernel job state → 前端展示状态映射（轨C 唯一映射点）。
 *
 * 权威州列表对照 src/config/db/schema.postgres.ts JOB_STATES（:578 起,
 * §9.2 状态机 11 州）。刻意**不 import** schema——保持前端 bundle 干净
 * （drizzle 不入客户端,契约层同款纪律,见 src/shared/contracts/jobs.ts 头注）,
 * 仅以本注释对照冻结:
 *
 *   ACCEPTED / QUEUED                                  → pending
 *   DISPATCHING / RUNNING / RECONCILING /
 *   QUARANTINED / SUSPENDED                            → generating
 *   SUCCEEDED                                          → completed
 *   FAILED / CANCELED / EXPIRED                        → failed
 *
 * 未知态保守归 generating——前向兼容内核未来新增的中间态:宁可多转一会儿
 * 圈（下一帧/快照终会带来可判定态）,不可把未知态误报成成功或失败。
 */

export type JobUiStatus = 'pending' | 'generating' | 'completed' | 'failed';

const STATE_TO_UI_STATUS: Record<string, JobUiStatus> = {
  ACCEPTED: 'pending',
  QUEUED: 'pending',
  DISPATCHING: 'generating',
  RUNNING: 'generating',
  RECONCILING: 'generating',
  QUARANTINED: 'generating',
  SUSPENDED: 'generating',
  SUCCEEDED: 'completed',
  FAILED: 'failed',
  CANCELED: 'failed',
  EXPIRED: 'failed',
};

export function mapKernelState(state: string): JobUiStatus {
  return STATE_TO_UI_STATUS[state] ?? 'generating';
}

/** UI 终态判定（completed/failed 后:轮询停止、SSE 主动关流、onSettled 触发）。 */
export function isTerminalUiStatus(status: JobUiStatus): boolean {
  return status === 'completed' || status === 'failed';
}
