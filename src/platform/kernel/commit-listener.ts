/**
 * 内核提交后通知(2026-10-23,用户级状态信号 contracts/user-signal.ts 的发布点)。
 *
 * 受理与结算是内核的资金事务;事务**提交之后**这里通知一声「这张 job 变了」,
 * 由宿主进程决定怎么转告前端(platform-executor 注册的监听器查出发起人,
 * 推 `jobs` 信号到其 `user:` 频道)。
 *
 * 纪律:
 *   - 内核不依赖任何推送实现:默认没有监听器 = 零副作用(内核测试、BFF
 *     进程都是这样);监听器由宿主在启动时 `setKernelCommitListener` 注入。
 *   - 通知永远在事务之外、永不抛:监听器同步抛或返回 rejected promise 都
 *     被吞掉,资金路径看不到它的任何错误,也不等它。
 *   - 至多一次、尽力而为:前端各读面保留慢速兜底轮询,丢一条只是晚一拍。
 */

export interface KernelCommitEvent {
  type: 'job.accepted' | 'job.settled';
  jobId: string;
  /** 已知时带上(受理处手里就有),省监听器一次查库;缺省由监听器自己查。 */
  userId?: string;
}

export type KernelCommitListener = (
  event: KernelCommitEvent
) => void | Promise<void>;

let listener: KernelCommitListener | null = null;

/** 宿主启动时注册;传 null 撤销(单测用)。只有一个槽位,后注册的覆盖先前的。 */
export function setKernelCommitListener(next: KernelCommitListener | null) {
  listener = next;
}

export function notifyKernelCommit(event: KernelCommitEvent): void {
  const current = listener;
  if (!current) return;
  try {
    void Promise.resolve(current(event)).catch(() => undefined);
  } catch {
    // 监听器同步抛:资金事务已经提交,这里只是快路,吞掉。
  }
}
