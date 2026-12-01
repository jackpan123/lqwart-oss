/**
 * 用户级状态信号的执行器侧发布(contracts/user-signal.ts)。
 *
 * - `jobs`:注册内核提交后监听器(kernel/commit-listener.ts)。车道与
 *   reconciler 的每一次受理 / 结算提交之后,查出 job 发起人,推一条信号到
 *   其 `user:` 频道 —— 积分 chip 与 Director 资源库据此立刻重拉。
 * - `production`:`/tasks/production-run` 每推进一棒之后推一条。
 *
 * 投递走 publishUserSignals(执行器没有 DO binding → HTTP 桥
 * AGENT_RELAY_PUBLISH_URL + PLATFORM_RPC_SECRET;没配就静默)。全程即发即忘:
 * 查库失败或投递失败都只丢这一条信号,前端兜底轮询会补上。
 */
import type { KernelDb } from '@/platform/kernel/accept';
import { setKernelCommitListener } from '@/platform/kernel/commit-listener';
import { eq } from 'drizzle-orm';

import * as schema from '@/config/db/schema.postgres';
import { publishUserSignals } from '@/shared/models/agent-relay-publish';

import { log } from '../../shared/logger';

const SERVICE = 'platform-executor';

export function installUserSignalPublisher(db: KernelDb): void {
  setKernelCommitListener(async (event) => {
    try {
      const userId = event.userId ?? (await jobCreator(db, event.jobId));
      if (!userId) return;
      publishUserSignals(userId, [
        { topic: 'jobs', jobId: event.jobId, at: Date.now() },
      ]);
    } catch (err) {
      log.warn('user signal (jobs) skipped', {
        service: SERVICE,
        jobId: event.jobId,
        err: String(err).slice(0, 200),
      });
    }
  });
}

async function jobCreator(db: KernelDb, jobId: string): Promise<string | null> {
  const [row] = await db
    .select({ userId: schema.job.createdByUserId })
    .from(schema.job)
    .where(eq(schema.job.id, jobId))
    .limit(1);
  return row?.userId ?? null;
}

/** 制作运行推进一棒之后调用;永不抛。 */
export async function publishProductionSignal(
  db: KernelDb,
  runId: string
): Promise<void> {
  try {
    const [run] = await db
      .select({
        userId: schema.directorProductionRun.userId,
        storyId: schema.directorProductionRun.storyId,
      })
      .from(schema.directorProductionRun)
      .where(eq(schema.directorProductionRun.id, runId))
      .limit(1);
    if (!run) return;
    publishUserSignals(run.userId, [
      { topic: 'production', runId, storyId: run.storyId, at: Date.now() },
    ]);
  } catch (err) {
    log.warn('user signal (production) skipped', {
      service: SERVICE,
      runId,
      err: String(err).slice(0, 200),
    });
  }
}
