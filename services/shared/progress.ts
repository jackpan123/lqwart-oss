/**
 * 生成进度事件发布(W2 轨B1;契约 src/shared/contracts/job-progress.ts,
 * 冻结线格式:XADD 载荷 = SSE data 帧)。
 *
 * 写侧约定(读侧 SSE 端点同约定,后续 PR):
 * - `progress:seq:{jobId}` INCR → 每 job 单调 seq(客户端去重/保序);
 * - `progress:{jobId}` XADD 单字段 `json` = JSON.stringify(JobProgressEvent);
 * - 两键各补 PEXPIRE 固定 2h:进度事件是瞬态数据(ADR 0005 硬线:Redis
 *   永不为权威),2h 盖过最长视频 deadline(15min 级)+ 断线重连窗仍有
 *   充足余量;不取 deadline+1h 方案 —— 那要求发布点都拿得到 deadline,
 *   换简单常量,过期后读侧自然回退 PG 快照。
 *
 * **全程吞错**(Push-R6 判定线):Redis 任何故障(含 failOps 注入、凭据
 * 置换、网络分区)只降级掉进度推送,绝不外溢到生成主链路 —— 调用方可以
 * 放心 await 本函数,它永不 reject。
 */
import type { JobProgressEvent } from '@/shared/contracts/job-progress';
import type { CachePort } from '@/shared/lib/cache/port';

import { log } from './logger';

/** 进度键 TTL:固定 2h(见文件头注释的取舍)。 */
export const PROGRESS_TTL_MS = 2 * 3600_000;

export const progressStreamKey = (jobId: string): string => `progress:${jobId}`;
export const progressSeqKey = (jobId: string): string => `progress:seq:${jobId}`;

/**
 * 发布一条进度事件:INCR 取 seq 覆写 event.seq → XADD → 双键 PEXPIRE。
 * cache=null(env 未配置)直接返回 —— fail-open 即设计。
 */
export async function publishJobProgress(
  cache: CachePort | null,
  event: JobProgressEvent
): Promise<void> {
  if (!cache) return;
  try {
    const seq = await cache.incr(progressSeqKey(event.jobId));
    const wire: JobProgressEvent = { ...event, seq };
    await cache.xadd(progressStreamKey(event.jobId), {
      json: JSON.stringify(wire),
    });
    await cache.pexpire(progressStreamKey(event.jobId), PROGRESS_TTL_MS);
    await cache.pexpire(progressSeqKey(event.jobId), PROGRESS_TTL_MS);
  } catch (error) {
    log.warn('job progress publish swallowed (Redis must never block the lane)', {
      jobId: event.jobId,
      kind: event.kind,
      error: String(error).slice(0, 200),
    });
  }
}

/**
 * 便捷面:发布 state 快照事件(接线点少写样板)。state 传 kernel 权威点
 * 形态字符串;终态成功时带 assetRefs(media_asset r2Key 列表)。
 */
export async function publishJobState(
  cache: CachePort | null,
  jobId: string,
  state: string,
  opts: { assetRefs?: string[] } = {}
): Promise<void> {
  await publishJobProgress(cache, {
    jobId,
    seq: 0, // publishJobProgress 以 INCR 结果覆写
    kind: 'state',
    state,
    ...(opts.assetRefs !== undefined ? { assetRefs: opts.assetRefs } : {}),
    ts: Date.now(),
  });
}
