/**
 * 本地 HTTP TaskBus(W2 轨E e2e 基建)——TaskBus 端口(taskbus.ts)的
 * 进程内实现:e2e/本地开发用,让「受理 → Cloud Tasks 推送 → executor」
 * 闭环在无 GCP 依赖的环境里跑通。仅当 env `TASKBUS_MODE=local-http` 时
 * 被两个服务的 index.ts 选用;生产不设该 env,零影响。
 *
 * 语义对齐端口契约(taskbus.ts 头注释):
 * - createTask 幂等:同 taskId 重复创建返回 'already_exists'(Map 去重;
 *   与 Cloud Tasks 的具名 task tombstone 一致,执行后名字短期不可复用
 *   ——本实现直接永不复用,e2e 进程生命周期内足够);
 * - 投递 = 一次尽力:createTask 记账后立即返回 'created',按
 *   scheduleAtMs(若有)setTimeout 延迟后 fetch POST spec.url,投递错误
 *   吞掉只打日志——真 Cloud Tasks 会按退避重试,本地不重试,兜底靠
 *   补偿扫描(/reconcile)与派发账本(PENDING 也可被直接认领,E-11);
 * - taskExists:仅在「已创建且尚未投递完成」窗口内为 true——供补偿扫描
 *   在重驱前确认原 task 已不在队列(spec §10-5 的本地等价物)。
 */
import { log } from './logger';
import type { TaskBus, TaskSpec } from './taskbus';

export interface LocalHttpTaskBusOptions {
  fetchImpl?: typeof fetch;
}

export function createLocalHttpTaskBus(
  opts: LocalHttpTaskBusOptions = {}
): TaskBus {
  const fetchImpl = opts.fetchImpl ?? fetch;
  /** 见过的所有 task 名(幂等去重;进程生命周期内不复用)。 */
  const seen = new Map<string, TaskSpec>();
  /** 已创建、尚未完成那次尽力投递的 task 名(taskExists 的口径)。 */
  const pending = new Set<string>();

  async function deliver(spec: TaskSpec): Promise<void> {
    try {
      const response = await fetchImpl(spec.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(spec.payload),
      });
      // 消费 body,避免 undici 连接悬挂(taskbus.ts 同款纪律)。
      await response.arrayBuffer().catch(() => undefined);
      if (!response.ok) {
        log.warn(
          'local taskbus: delivery got non-2xx (no retry; scan is the net)',
          {
            taskId: spec.taskId,
            url: spec.url,
            status: response.status,
          }
        );
      }
    } catch (error) {
      log.warn('local taskbus: delivery failed (no retry; scan is the net)', {
        taskId: spec.taskId,
        url: spec.url,
        error: String(error).slice(0, 200),
      });
    } finally {
      // 无论成败,这次尽力投递已结束——从「仍在队列」中移除,让重驱
      // 扫描的 taskExists 前置检查能够放行。
      pending.delete(spec.taskId);
    }
  }

  return {
    async createTask(spec) {
      if (seen.has(spec.taskId)) return 'already_exists';
      seen.set(spec.taskId, spec);
      pending.add(spec.taskId);
      const delayMs = Math.max(
        0,
        (spec.scheduleAtMs ?? Date.now()) - Date.now()
      );
      // 不 await:入队成功 ≠ 已投递(Cloud Tasks 同款解耦);unref 让
      // 进程退出不被挂起的延迟投递拖住。
      const timer = setTimeout(() => void deliver(spec), delayMs);
      timer.unref?.();
      return 'created';
    },
    async taskExists(taskId) {
      return pending.has(taskId);
    },
  };
}
