/**
 * sentinel(W1-E):自 services/platform-worker/src/sentinel.ts 迁入,随
 * /reconcile 的 5 分钟节拍运行(常驻 1-min cron 退役)。ADR 0002 §7 语义
 * 原样:内核不变量出数字,breach → log + webhook。
 *
 * outbox 背压项随 kernel_outbox 退役换血:继任指标 = 最老 PENDING 派发
 * 行龄(oldestPendingDispatchAgeMs)—— 同样回答「受理了却迟迟没送出去的
 * 工作积压了多久」。
 */
import type { KernelDb } from '@/platform/kernel/accept';
import { oldestPendingDispatchAgeMs } from '@/platform/kernel/dispatch';
import { sentinelSnapshot } from '@/platform/kernel/reconcile';

import { log } from '../../shared/logger';

export interface SentinelDeps {
  db: KernelDb;
  /** Optional alert webhook (Slack/Discord/etc.); unset = log only. */
  alertWebhookUrl?: string;
}

export async function sentinelPass(
  deps: SentinelDeps,
  reconciled: { processed: number; repaired: number; alerts: string[] }
): Promise<{ breaches: string[] }> {
  const { db } = deps;
  let dispatchBacklogAgeMs: number | null = null;
  try {
    dispatchBacklogAgeMs = await oldestPendingDispatchAgeMs(db);
  } catch {
    dispatchBacklogAgeMs = null;
  }
  const snapshot = await sentinelSnapshot(db);
  const breaches: string[] = [...reconciled.alerts];
  if (snapshot.heldReservationOrphans > 0) {
    breaches.push(
      `MONEY INVARIANT: ${snapshot.heldReservationOrphans} HELD reservation(s) under terminal jobs`
    );
  }
  if (dispatchBacklogAgeMs !== null && dispatchBacklogAgeMs > 300_000) {
    breaches.push(
      `dispatch PENDING backlog for ${Math.round(dispatchBacklogAgeMs / 1000)}s`
    );
  }
  if (snapshot.unreplayedDlq > 0) {
    breaches.push(`${snapshot.unreplayedDlq} unreplayed DLQ record(s)`);
  }
  const emit = breaches.length > 0 ? log.error : log.info;
  emit(breaches.length > 0 ? 'sentinel breach' : 'sentinel heartbeat', {
    ...snapshot,
    dispatchBacklogAgeMs,
    reconciled: {
      processed: reconciled.processed,
      repaired: reconciled.repaired,
    },
    breaches,
    at: new Date().toISOString(),
  });
  if (breaches.length > 0 && deps.alertWebhookUrl) {
    // fire-and-forget:告警失败绝不拖垮节拍。
    void fetch(deps.alertWebhookUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        text: `lqwart sentinel: ${breaches.join(' | ')}`,
      }),
    }).catch(() => undefined);
  }
  return { breaches };
}
