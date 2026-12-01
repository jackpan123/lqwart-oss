/**
 * Kernel kill switches (ADR 0002 §4 S11) on the existing `config` KV table.
 * Default-on so an empty table means "normal operation":
 *
 * - kernel.accept_new_jobs — 'off' makes acceptJob refuse BEFORE any write
 *   (the §9.4 "reject before reserve" shape); the global intake brake.
 *
 * (kernel.relay_enabled 随 outbox relay 一并退役,W1-E:派发排水开关的
 * 继任是 Cloud Tasks 队列级 pause——gcloud tasks queues pause,平台侧
 * 能力,无需内核 flag。)
 *
 * Values live in Postgres, not env vars: flipping a switch must not require
 * a deploy, and the DB is the same authority every other kernel decision
 * reads.
 */
import { eq } from 'drizzle-orm';

import * as schema from '@/config/db/schema.postgres';

import type { KernelDb } from './accept';

export const KERNEL_FLAGS = [
  'kernel.accept_new_jobs',
  // crash 注入器(验证专用,Push-R3):'on' 使 executor 的 dispatch 车道在
  // claimDispatch 成功后、任何供应商副作用之前硬退进程(process.exit)——
  // 制造「租约在持 + 实例死亡」的接管前态(W1-G 接线,继承 PG-R5 的
  // worker tick 机制)。语义路径零涉足。
  'kernel.die_now',
  // Push-R1 注入器(验证专用,W1-G):'on' 使 TaskBus adapter 的 createTask
  // 全失败(services/shared/taskbus.ts 的 failCreate 钩子,W1-E 接线)。
  // 受理事务照常提交,attempt 停留 PENDING 等补偿扫描重驱——受理与派发
  // 解耦的判定线(docs/adr/0005-results/README.md Push-R1)。
  'kernel.dispatch_create_fail',
  // Push-R2 子注入器(验证专用,W1-G):'on' 使 enqueueAttempt 在 createTask
  // 成功后丢弃 ENQUEUED 回写(services/shared/dispatch.ts 的
  // failEnqueuedWriteback 钩子,仅 platform-api 接线)——制造「task 已入队、
  // 账本停 PENDING」的 E-18 形态,补偿扫描补建撞 ALREADY_EXISTS 收敛。
  'kernel.dispatch_enqueued_writeback_fail',
  // Push-R6 注入器(验证专用,W2 轨B1):'on' 使 CachePort 所有操作直接
  // 抛错(src/shared/lib/cache/port.ts 的 failOps 钩子,双服务接线)——
  // 模拟 Upstash 全故障;判定线 = 进度发布吞错、生成主链路零受阻
  // (docs/adr/0005-results/README.md Push-R6)。另一条注入路径是凭据
  // 置换(env 换无效 token),无需本 flag。
  'kernel.cache_ops_fail',
  // 影子计价(Task 11):'on' 让受理在 v1 计价旁边把定义层的 v2 报价再算一遍,
  // 只产出一条观测(日志),不碰价目版本/预留额/账本/路由/结果。
  // **默认关**,而且是由调用点显式传 `getFlag(db, name, 'off')` 关的 ——
  // getFlag 的全局默认是 'on'(空表 = 正常运营,那是给安全闸用的语义),
  // 沿用它会让一张什么都没配的库直接把影子打开。
  'kernel.pricing_shadow_v2',
] as const;

export type KernelFlag = (typeof KERNEL_FLAGS)[number];

export async function getFlag(
  db: KernelDb,
  name: KernelFlag,
  fallback: 'on' | 'off' = 'on'
): Promise<string> {
  const [row] = await db
    .select({ value: schema.config.value })
    .from(schema.config)
    .where(eq(schema.config.name, name))
    .limit(1);
  return row?.value ?? fallback;
}

export async function setFlag(
  db: KernelDb,
  name: KernelFlag,
  value: 'on' | 'off'
): Promise<void> {
  await db
    .insert(schema.config)
    .values({ name, value })
    .onConflictDoUpdate({ target: schema.config.name, set: { value } });
}
