/**
 * 入队编排(W1-E,ADR 0005 §3.1 步骤 3):受理事务提交后把 attempt 的
 * dispatch task 塞进 TaskBus,并按结果回写派发账本。platform-api 的三个
 * accept 调用点与 executor 补偿扫描的补建路径共用这一个函数——两条路径
 * 的幂等/失败语义必须一字不差(E-05/E-18/E-19)。
 *
 * 语义:
 * - createTask 'created' 与 'already_exists' 一律按已入队处理(E-18:
 *   ENQUEUED 回写丢失后的补建撞 ALREADY_EXISTS 即此路径)→ markEnqueued
 *   (条件写,绝不把已推进的状态拉回);
 * - createTask 抛错(含 kernel.dispatch_create_fail 注入)→
 *   recordDispatchFailure(退避 + 预算耗尽转 FAILED),函数返回而不上抛:
 *   受理端点照常 2xx(E-04,受理与派发解耦),扫描端点计数后继续;
 * - task body 只带 jobId/attemptId/generation 引用(E-06),媒体与 prompt
 *   永不进队。
 */
import {
  countDispatchAttempt,
  markEnqueued,
  recordDispatchFailure,
} from '@/platform/kernel/dispatch';
import { dispatchTaskId } from '@/platform/kernel/ids';
import type { KernelDb } from '@/platform/kernel/accept';

import { log } from './logger';
import type { TaskBus } from './taskbus';

/** dispatch task 载荷(E-06:引用白名单,仅此三键)。 */
export interface DispatchTaskPayload {
  jobId: string;
  attemptId: string;
  generation: number;
}

/** poll task 载荷:续查第 poll 次(E-25 的「未来 Cloud Task」链)。 */
export interface PollTaskPayload extends DispatchTaskPayload {
  poll: number;
}

export const dispatchTaskUrl = (executorBaseUrl: string): string =>
  `${executorBaseUrl.replace(/\/$/, '')}/tasks/dispatch-attempt`;

/**
 * dispatch-attempt 的单次投递期限:与图像车道租约 / Cloud Run --timeout 同为
 * 1200s(lanes.ts DEFAULT_LEASE_MS)。队列默认 600s 会在内联 stepRetry 预算
 * (300+10+300+10+300 ≈ 920s)走完第三轮之前掐断连接 —— 三个 deadline 必须
 * 一起同步。poll-attempt 是单次短查,沿用队列默认即可。
 */
const DISPATCH_DEADLINE_SECONDS = 1200;

export const pollTaskUrl = (executorBaseUrl: string): string =>
  `${executorBaseUrl.replace(/\/$/, '')}/tasks/poll-attempt`;

export interface EnqueueDeps {
  db: KernelDb;
  taskBus: TaskBus;
  /** executor 服务基址(env EXECUTOR_BASE_URL;audience 取其 origin)。 */
  executorBaseUrl: string;
  /**
   * Push-R2 子注入钩子(kernel.dispatch_enqueued_writeback_fail,W1-G):
   * true = createTask 成功后丢弃 ENQUEUED 回写 —— 模拟「提交 task 与回写
   * 之间进程消失」的写丢失形态(E-18),不是回写抛错形态:除尝试计数外
   * 零记账,账本停 PENDING 等补偿扫描按确定性 name 补建。仅 platform-api
   * 接线;executor 的补建路径不接,注入解除后扫描恒能收敛。
   */
  failEnqueuedWriteback?: () => boolean | Promise<boolean>;
}

export interface EnqueueResult {
  enqueued: boolean;
  /** 'created' | 'already_exists';失败时缺席。 */
  outcome?: 'created' | 'already_exists';
  error?: string;
}

export async function enqueueAttempt(
  deps: EnqueueDeps,
  ref: DispatchTaskPayload
): Promise<EnqueueResult> {
  const taskId = dispatchTaskId(ref.attemptId, ref.generation);
  // 尝试计数先于创建(E-19,独立于成败;见 countDispatchAttempt 注释)。
  await countDispatchAttempt(deps.db, ref.attemptId).catch(() => undefined);
  try {
    const outcome = await deps.taskBus.createTask({
      taskId,
      url: dispatchTaskUrl(deps.executorBaseUrl),
      payload: { ...ref },
      dispatchDeadlineSeconds: DISPATCH_DEADLINE_SECONDS,
    });
    if (await deps.failEnqueuedWriteback?.()) {
      // 注入:task 已在队列里,回写被丢弃(见 EnqueueDeps 注释)。走普通
      // return 而非 throw —— 写丢失没有错误可记,recordDispatchFailure
      // 的退避记账不属于这个形态。
      log.warn('dispatch ENQUEUED writeback dropped by validation flag', {
        jobId: ref.jobId,
        attemptId: ref.attemptId,
        generation: ref.generation,
      });
      return { enqueued: false, error: 'enqueued_writeback dropped (Push-R2 injection)' };
    }
    await markEnqueued(deps.db, { attemptId: ref.attemptId, taskName: taskId });
    return { enqueued: true, outcome };
  } catch (error) {
    // 受理已提交,attempt 停留 PENDING 等补偿扫描(E-04);错误摘要入账。
    log.warn('dispatch enqueue failed; attempt stays PENDING', {
      jobId: ref.jobId,
      attemptId: ref.attemptId,
      generation: ref.generation,
      error: String(error).slice(0, 200),
    });
    await recordDispatchFailure(deps.db, {
      attemptId: ref.attemptId,
      error,
    }).catch((writeError) =>
      // 记账失败也不上抛:行保持 PENDING,next_dispatch_at 维持原值,
      // 扫描照样接手 —— 双重故障只损失退避精度,不损失任务。
      log.error('recordDispatchFailure failed', {
        attemptId: ref.attemptId,
        error: String(writeError).slice(0, 200),
      })
    );
    return { enqueued: false, error: String(error).slice(0, 200) };
  }
}
