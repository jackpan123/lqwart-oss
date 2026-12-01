/**
 * 回合作业等待器(GAP-1 P1)—— 一个 agent 回合内**唯一**的作业轮询器。
 *
 * ## 为什么必须是「一个回合一个轮询器」而不是「一个工具一个轮询」
 *
 * Cloudflare Worker 单次 invocation 的子请求预算是 1000,**每一条 `db()`
 * 查询都算一条**(先例:src/app/api/jobs/[id]/events/stream.ts 头注、
 * services/platform-executor/src/reconciler.ts)。一个自主回合会并发下十几
 * 单(出图/拍片/配乐/旁白),如果每个工具各自 1s 轮询自己那一单,150s 的
 * 视频单就是 150 条查询 × 并发数 —— 一个回合就能把预算打爆,而超预算的
 * 表现是整个请求被运行时掐断,不是某个工具失败。
 *
 * 所以本模块把**所有在等的 jobId 收进同一个集合**,每 tick 只发**一条**
 * SQL(`WHERE id IN (…) AND owner_id = ?`)。最坏情况(单支 30s 视频 420s
 * 预算)= 30/2 + 390/4 ≈ 113 次查询,**与并发作业数无关**。
 * 再叠一道硬闸 `MAX_TICKS`:到顶后所有还在等的 promise 一律以
 * `terminal:false` 兑现,让模型继续往下走或收尾 —— 绝不把回合挂死。
 *
 * ## 纪律
 *
 * - 只 await 不解码:CPU 限额没提高(wrangler.jsonc 无 limits 块),媒体
 *   字节一个也不进 Worker,这里只读几列标量。
 * - 不 `setInterval`:一个 while + await sleep 的循环,`pending` 空即退出,
 *   不留悬挂定时器。
 * - promise **恒兑现**:查询抛错只记日志继续下一 tick,预算到点按最后已知
 *   状态兑现。等待器不抛异常 —— 调用方是 agent 工具的 execute,抛出去整个
 *   回合会走 catch 路径(= 不计费的白送回合)。
 * - 属主收口在 where(`owner_id = userId`):模型编出来的 jobId 查不到别人
 *   的单,查无此单 = 立即以 `not_found` 终态兑现,不空等。
 *
 * 将来把「回合内同步等待」换成持久续跑(durable continuation)时,替换的是
 * 本文件的实现,`TurnJobWaiter` 这三个方法的签名不动。
 */
import 'server-only';

import { and, asc, eq, inArray } from 'drizzle-orm';

import { db } from '@/core/db';
import { job, mediaAsset } from '@/config/db/schema';
import { assetUrl } from '@/shared/blocks/image-suite/asset-url';

/** 一件产物(URL 由 assetUrl(r2Key) 拼;媒体基址未配时该件被丢弃)。 */
export interface TurnJobAsset {
  url: string;
  contentType: string;
  durationMs: number | null;
  width: number | null;
  height: number | null;
}

export interface TurnJobSnapshot {
  jobId: string;
  /**
   * 作业状态原值。列名是 `job.state`(规格里写的 `job.status` 是笔误,
   * 我们库里没有 status 列);查无此单为 `'not_found'`。
   */
  status: string;
  terminal: boolean;
  assets: TurnJobAsset[];
  /** 非成功终态的原因(errorCode,缺失时回落状态串);其余为 null。 */
  error: string | null;
  /** Public explanation for provider content-policy refusal; no raw provider payload. */
  errorMessage?: string | null;
}

export interface TurnJobWaiter {
  /** 登记一个作业并等它终态;超过 budgetMs 或全局 tick 预算返回 terminal:false。 */
  wait(jobId: string, budgetMs: number): Promise<TurnJobSnapshot>;
  /** 只读一次,不等。 */
  peek(jobIds: string[]): Promise<TurnJobSnapshot[]>;
  /** 已用 tick 数(诊断用)。 */
  ticks(): number;
}

/**
 * 终态词表。QUARANTINED(隔离待人工)在内核状态机里不是终态,但**对一个
 * 回合而言等价于终态** —— 人工介入之前它不会再动,继续等只是白烧 tick 预算
 * (active-jobs.ts 把它排除在「还在转」之外,同一判断)。
 */
const TERMINAL_STATES = new Set([
  'SUCCEEDED',
  'FAILED',
  'CANCELED',
  'EXPIRED',
  'QUARANTINED',
]);

/** 全局 tick 硬闸(见头注的子请求预算算术)。 */
const MAX_TICKS = process.env.DIRECTOR_TURN_RUNTIME === 'executor' ? 300 : 60;
/** tick 间隔:开局 30s 内 2s 一探,之后 4s —— 短单快返,长单省预算。 */
const FAST_WINDOW_MS = 30_000;
const FAST_TICK_MS = 2_000;
const SLOW_TICK_MS = 4_000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface JobRow {
  id: string;
  state: string;
  errorCode: string | null;
  errorMessage: string | null;
}

interface AssetRow {
  jobId: string | null;
  r2Key: string;
  contentType: string;
  width: number | null;
  height: number | null;
  durationMs: number | null;
}

interface WaitEntry {
  deadlineAt: number;
  lastStatus: string;
  resolve: (snapshot: TurnJobSnapshot) => void;
}

export function createTurnJobWaiter(
  userId: string,
  /**
   * 回合级中止信号(08-31 生产实锤 Worker exceeded memory limit 后加):
   * 信号一响,所有还在等的 promise 立刻以非终态兑现、循环退出 —— 等作业的
   * await 是回合里最长的挂点,不接信号,isolate 被回收时它什么都留不下。
   */
  signal?: AbortSignal
): TurnJobWaiter {
  let tickCount = 0;
  let looping = false;
  /** 终态快照缓存:终态不会再变,重复 wait/peek 直接命中,不再花查询。 */
  const settled = new Map<string, TurnJobSnapshot>();
  const pending = new Map<string, WaitEntry[]>();

  function unknownSnapshot(jobId: string, status: string): TurnJobSnapshot {
    return { jobId, status, terminal: false, assets: [], error: null };
  }

  /** 一次扫描 = 1 条 job 查询(+ 有成功单时 1 条产物查询)。 */
  async function scan(jobIds: string[]): Promise<TurnJobSnapshot[]> {
    if (jobIds.length === 0) return [];
    tickCount += 1;

    const rows = (await db()
      .select({
        id: job.id,
        state: job.state,
        errorCode: job.errorCode,
        errorMessage: job.errorMessage,
      })
      .from(job)
      .where(
        and(inArray(job.id, jobIds), eq(job.createdByUserId, userId))
      )) as JobRow[];
    const byId = new Map(rows.map((row) => [row.id, row]));

    const succeeded = rows
      .filter((row) => row.state === 'SUCCEEDED')
      .map((row) => row.id);
    const assetsByJob = new Map<string, TurnJobAsset[]>();
    if (succeeded.length > 0) {
      const assetRows = (await db()
        .select({
          jobId: mediaAsset.jobId,
          r2Key: mediaAsset.r2Key,
          contentType: mediaAsset.contentType,
          width: mediaAsset.width,
          height: mediaAsset.height,
          durationMs: mediaAsset.durationMs,
        })
        .from(mediaAsset)
        .where(inArray(mediaAsset.jobId, succeeded))
        /* 按生成序:多产物单(一次出 4 张图)的 assets[0] 必须稳定,
           落版口取的就是它 —— 与 reconcile 的「首件」同一口径。 */
        .orderBy(asc(mediaAsset.createdAt))) as AssetRow[];
      for (const asset of assetRows) {
        if (!asset.jobId) continue;
        const url = assetUrl(asset.r2Key);
        // 媒体基址未配 = 拼不出 URL(部署配置故障)。丢弃而不是给一个
        // 必 404 的串 —— 调用方据此报「产物不可读」,不会把坏 URL 落库。
        if (!url) continue;
        const list = assetsByJob.get(asset.jobId) ?? [];
        list.push({
          url,
          contentType: asset.contentType,
          durationMs: asset.durationMs,
          width: asset.width,
          height: asset.height,
        });
        assetsByJob.set(asset.jobId, list);
      }
    }

    return jobIds.map((jobId) => {
      const row = byId.get(jobId);
      if (!row) {
        // 属主不符 / 不存在:立即终态,别让模型编出来的 id 空等到预算耗尽。
        return {
          jobId,
          status: 'not_found',
          terminal: true,
          assets: [],
          error: 'not_found',
        };
      }
      const terminal = TERMINAL_STATES.has(row.state);
      return {
        jobId,
        status: row.state,
        terminal,
        assets: assetsByJob.get(jobId) ?? [],
        errorMessage:
          terminal &&
          row.state !== 'SUCCEEDED' &&
          row.errorMessage?.includes('content_policy_violation')
            ? 'The provider refused this media under its content policy. Do not automatically retry or substitute another model; report the refusal.'
            : null,
        error:
          terminal && row.state !== 'SUCCEEDED'
            ? (row.errorCode ?? row.state)
            : null,
      };
    });
  }

  /**
   * 「可以收工了」的判据。终态是必要条件但不充分:SUCCEEDED 却一件产物
   * 都读不到,多半是产物行还没可见的时序(见 runLoop 里的注释)——
   * 这种快照不进终态缓存,否则一次 peek 就把它钉死,后面所有 wait 都会
   * 立刻拿到一个没有 URL 的空壳。
   */
  function isFinal(snapshot: TurnJobSnapshot): boolean {
    return (
      snapshot.terminal &&
      (snapshot.status !== 'SUCCEEDED' || snapshot.assets.length > 0)
    );
  }

  function settle(jobId: string, snapshot: TurnJobSnapshot): void {
    if (isFinal(snapshot)) settled.set(jobId, snapshot);
    const entries = pending.get(jobId);
    pending.delete(jobId);
    for (const entry of entries ?? []) entry.resolve(snapshot);
  }

  /** tick 预算耗尽:所有还在等的以最后已知状态非终态兑现,绝不挂死。 */
  function drainAll(): void {
    for (const [jobId, entries] of [...pending.entries()]) {
      pending.delete(jobId);
      for (const entry of entries) {
        entry.resolve(unknownSnapshot(jobId, entry.lastStatus));
      }
    }
  }

  async function runLoop(): Promise<void> {
    if (looping) return;
    looping = true;
    const startedAt = Date.now();
    try {
      while (pending.size > 0) {
        if (signal?.aborted || tickCount >= MAX_TICKS) {
          drainAll();
          break;
        }
        const elapsed = Date.now() - startedAt;
        await sleep(elapsed < FAST_WINDOW_MS ? FAST_TICK_MS : SLOW_TICK_MS);

        const ids = [...pending.keys()];
        let snapshots: TurnJobSnapshot[] = [];
        try {
          snapshots = await scan(ids);
        } catch (err) {
          // 瞬断不掀桌:这一 tick 当没看见,下一 tick 再来(预算仍在走,
          // 所以不会因为 DB 一直不通而无限循环)。
          console.error('[director-turn-jobs] scan failed', err);
        }

        for (const snapshot of snapshots) {
          const entries = pending.get(snapshot.jobId);
          if (!entries) continue;
          /*
           * SUCCEEDED 但产物行还没可见是真实存在的时序(reconcile 里同款
           * 兜底:「SUCCEEDED 但产物行未见 —— 下次对账再来」)。这里在预算
           * 内继续等,免得工具拿到一个「成功但没有 URL」的空壳去落版。
           */
          if (isFinal(snapshot)) {
            settle(snapshot.jobId, snapshot);
            continue;
          }
          for (const entry of entries) entry.lastStatus = snapshot.status;
        }

        const now = Date.now();
        for (const [jobId, entries] of [...pending.entries()]) {
          const alive = entries.filter((entry) => {
            if (entry.deadlineAt > now) return true;
            entry.resolve(unknownSnapshot(jobId, entry.lastStatus));
            return false;
          });
          if (alive.length === 0) pending.delete(jobId);
          else pending.set(jobId, alive);
        }
      }
    } catch (err) {
      /*
       * 循环体自己炸了(理论上进不来:scan 已经自己吞了异常)。这里必须
       * 把所有在等的兑现掉 —— 循环是 `void runLoop()` 起的,异常没人接,
       * 而没兑现的 promise 会把整个回合挂到 TURN_TIMEOUT 才死。
       */
      console.error('[director-turn-jobs] loop crashed', err);
      drainAll();
    } finally {
      looping = false;
    }
  }

  async function peekJobs(jobIds: string[]): Promise<TurnJobSnapshot[]> {
    const unique = [...new Set(jobIds)];
    const fresh = unique.filter((id) => !settled.has(id));
    let scanned: TurnJobSnapshot[] = [];
    if (fresh.length > 0) {
      try {
        scanned = await scan(fresh);
      } catch (err) {
        console.error('[director-turn-jobs] peek failed', err);
      }
    }
    const byId = new Map(scanned.map((snapshot) => [snapshot.jobId, snapshot]));
    for (const snapshot of scanned) {
      if (isFinal(snapshot)) settled.set(snapshot.jobId, snapshot);
    }
    return unique.map(
      (id) => settled.get(id) ?? byId.get(id) ?? unknownSnapshot(id, 'unknown')
    );
  }

  async function waitForJob(
    jobId: string,
    budgetMs: number
  ): Promise<TurnJobSnapshot> {
    const cached = settled.get(jobId);
    if (cached) return cached;

    // 已中止 / 预算 ≤ 0 视同 peek:不进循环,省一次 sleep。
    if (signal?.aborted || budgetMs <= 0) {
      const [snapshot] = await peekJobs([jobId]);
      return snapshot ?? unknownSnapshot(jobId, 'unknown');
    }

    // 前面的出图可能已经耗尽轮询额度;仍须读一次最新状态,不能把后续
    // 已失败的拍片任务误报成 unknown/running。
    if (tickCount >= MAX_TICKS) {
      const [snapshot] = await peekJobs([jobId]);
      return snapshot ?? unknownSnapshot(jobId, 'unknown');
    }

    const promise = new Promise<TurnJobSnapshot>((resolve) => {
      const entry: WaitEntry = {
        deadlineAt: Date.now() + budgetMs,
        // 一次都没扫到过就超预算时按这个报(与 peek 的兜底同词)。
        lastStatus: 'unknown',
        resolve,
      };
      const entries = pending.get(jobId);
      if (entries) entries.push(entry);
      else pending.set(jobId, [entry]);
    });
    // 循环自管生命周期(pending 空即退出);已在跑时这次调用是空操作。
    void runLoop();
    return promise;
  }

  /* 方法体写成局部函数再装配:调用方解构(const { wait } = waiter)后
     `this` 会丢,方法字面量里用 this 是个静默陷阱。 */
  return { wait: waitForJob, peek: peekJobs, ticks: () => tickCount };
}
