/**
 * 一条信号只说「你名下的某类状态变了,该重拉」,**不带数据本体**:真相永远
 * 在 DB,页面收到信号后照旧走既有的 GET 读面。所以丢一条信号的代价只是
 * 晚一拍 —— 各读面保留慢速兜底轮询,不会永久不一致。
 *
 * 通道复用 AgentRelay(Durable Object):DO 名 `user:${userId}`,与会话级
 * `ori:` / `director:` 并列;票由 `/api/agent/ws-token` 以 `kind: 'user'`
 * 签发,sessionId 必须就是登录用户自己的 id。
 *
 * 发布点(服务端提交之后、即发即忘):
 *   - `jobs`:内核受理 / 结算(acceptJob、settleSuccess、settleFailure)——
 *     积分 held/available 随之变化,所以积分 chip 也听这一类;
 *   - `production`:制作运行每推进一棒(executor `/tasks/production-run`)。
 */
import { z } from 'zod';

export const USER_SIGNAL_TOPICS = ['jobs', 'production'] as const;
export type UserSignalTopic = (typeof USER_SIGNAL_TOPICS)[number];

export const UserSignal = z.object({
  topic: z.enum(USER_SIGNAL_TOPICS),
  jobId: z.string().max(128).optional(),
  runId: z.string().max(128).optional(),
  storyId: z.string().max(128).optional(),
  /** 发布时刻,epoch 毫秒;只用于调试与去重,不参与业务判断。 */
  at: z.number(),
});
export type UserSignal = z.infer<typeof UserSignal>;

/** 浏览器内的分发事件名:`window.dispatchEvent(new CustomEvent(…, { detail }))`。 */
export const USER_SIGNAL_EVENT = 'lqw:user-signal';
