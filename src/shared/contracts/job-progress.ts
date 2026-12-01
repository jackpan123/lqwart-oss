/**
 * 进度通道契约（W2 契约冻结 PR；手册卷2-12 §B.3 zod 化落地）。
 *
 * JobProgressEvent 是「线格式」：Upstash XADD 载荷 = SSE data 帧,一份定义。
 * 手册原桥接方案（kernel_outbox → relay → Streams）已随 W1-E 退役 outbox
 * 表失效;W2 实现为 services/shared/progress.ts 在事务提交后直写 Upstash
 * （发布的是已提交快照,天然 events-only-after-commit）,SSE 端点读
 * Streams、Redis 故障时流内降级为 PG 轮询合成事件（spec 硬线:Redis 永不
 * 为权威,任何疑点回退 Postgres）。
 *
 * SSE 线格式（冻结）:
 *   帧:      event: <kind>\n data: <JobProgressEvent JSON>\n id: <streamId>\n\n
 *   心跳:    每 ~15s 注释帧 ':hb\n\n'（防 CF/代理 ~100s 无字节断连）
 *   断点续读: 客户端带 Last-Event-ID → 服务端从该 stream id 之后续读
 *   结束:    推送终态帧后 close（TERMINAL_STATES,kernel state.ts）
 *   降级:    Redis 故障 → 'event: transport-degraded' 注释性事件后转 PG 轮询源
 *
 * state 恒为 kernel 权威点形态（transitionJob 刚 commit 的态）;
 * phase/etaSeconds/queuePosition 是视频展示增强,状态机忽略之、仅
 * useGenerationJob 透出给 UI（卷2-12 不变量）。W2 阶段 kernel 不产
 * phase/progress/queue 值——字段位冻结,值域随 W3 视频域点亮。
 */
import { z } from 'zod';

import type { JobBundle } from './jobs';

export const VideoPhase = z.enum([
  'queued',
  'dispatching',
  'rendering',
  'encoding',
  'persisting',
]);
export type VideoPhase = z.infer<typeof VideoPhase>;

export const JobProgressEvent = z.object({
  jobId: z.string(),
  /** 每 job 单调（INCR progress:seq:{jobId}）;客户端去重/保序。 */
  seq: z.number().int(),
  kind: z.enum(['state', 'progress', 'queue', 'heartbeat']),
  /** kernel 权威点形态（JOB_STATES 值域,契约层不复制枚举）。 */
  state: z.string(),
  phase: VideoPhase.optional(),
  /** 0..1（provider 报 % 时;无则省略）。 */
  progress: z.number().min(0).max(1).optional(),
  etaSeconds: z.number().optional(),
  queuePosition: z.number().int().optional(),
  /** 终态成功时的 mediaAsset 引用（r2Key 列表）。 */
  assetRefs: z.array(z.string()).optional(),
  /** server epoch ms。 */
  ts: z.number().int(),
});
export type JobProgressEvent = z.infer<typeof JobProgressEvent>;

// —— 轮询回退快照（GET /api/jobs/{id} 返回体;手册 02-12 §B.3.3 骨架 +
//    errorCode/reservation 两字段演进——积分轨与失败 UI 都要用）——
export const JobSnapshot = z.object({
  jobId: z.string(),
  state: z.string(),
  errorCode: z.string().nullable(),
  /** 供应商原话(见 JobBundle.job.providerMessage);无则 null。 */
  providerMessage: z.string().nullable(),
  phase: VideoPhase.optional(),
  progress: z.number().optional(),
  etaSeconds: z.number().optional(),
  queuePosition: z.number().int().optional(),
  /** = media_asset.r2Key 列表（快照面不含 contentType/bytes,详情走资产端点）。 */
  assetRefs: z.array(z.string()),
  reservation: z
    .object({ id: z.string(), state: z.string(), credits: z.number().int() })
    .nullable(),
  /** 快照生成时刻 epoch ms（BFF 投影时间,非 DB 行时间）。 */
  updatedAt: z.number().int(),
});
export type JobSnapshot = z.infer<typeof JobSnapshot>;

/**
 * 进行中 job 摘要(GET /api/jobs/active 返回体;2026-08-19)。
 *
 * 工作台占位卡的**断线补账**用:trackedJobs 只活在组件内存态,切路由即
 * 卸载丢失,而 job 还在跑 —— 挂载时按本契约从服务端还原,真相源是 job 表
 * 而不是把内存态塞进 localStorage(那会陈旧且跨端不一致)。
 * modelName 已在服务端 join 好 displayName —— 消费方(两个域的工作台)
 * 不必各自去池里反查。
 */
export const ActiveJobSummary = z.object({
  jobId: z.string(),
  modelName: z.string(),
  createdAt: z.number().int(),
});
export type ActiveJobSummary = z.infer<typeof ActiveJobSummary>;

export const ActiveJobList = z.object({
  jobs: z.array(ActiveJobSummary),
});
export type ActiveJobList = z.infer<typeof ActiveJobList>;

/**
 * JobBundle → JobSnapshot 纯投影（BFF GET /api/jobs/[id] 与测试共用,
 * 单一投影点防止两面漂移）。phase/progress/eta/queue W2 恒 undefined。
 */
export function toJobSnapshot(bundle: JobBundle, now: number): JobSnapshot {
  return {
    jobId: bundle.job.id,
    state: bundle.job.state,
    errorCode: bundle.job.errorCode,
    providerMessage: bundle.job.providerMessage ?? null,
    assetRefs: bundle.assets.map((a) => a.r2Key),
    reservation: bundle.reservation,
    updatedAt: now,
  };
}
