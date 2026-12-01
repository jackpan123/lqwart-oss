import { seedApprovedTestRoute } from '../kernel/supply-fixture';
/**
 * platform-executor 服务测试(W1-E 真逻辑,ADR 0005 §3.1-3.2)。
 *
 * 经 HTTP 路由面(createExecutorApp)驱动完整推送回路,PGlite 真迁移链 +
 * stub 供应商 + fakeTaskBus/fakeMediaStore,不碰网络:
 * - 图像:dispatch-attempt 一次请求打穿 生成→persist→settle,重复投递
 *   被 CAS 吸收(恰一次三元组,E-13/E-32);
 * - 视频:dispatch 提交供应商 + 安排续查 task(E-25 无进程内循环),
 *   poll-attempt 收敛终局;
 * - gates:缺 key → FAILED + hold 释放 + 零供应商调用;
 * - /reconcile:torn-dispatch 补建(E-30 形态)、taskExists 门控的
 *   generation 重驱(E-16/E-28)、过期租约释放(E-27);
 * - HTTP 纪律:坏载荷 400、未配置 503、吸收路径 2xx(手册 §7)。
 */
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import * as schema from '@/config/db/schema.postgres';
import { acceptJob, billableSeconds } from '@/platform/kernel/accept';
import { claimDispatch, markEnqueued } from '@/platform/kernel/dispatch';
import { dispatchTaskId, pollTaskId } from '@/platform/kernel/ids';
import type { VideoProviderAdapter } from '@/platform/kernel/provider';

import {
  createExecutorApp,
  type ExecutorDeps,
} from '../../services/platform-executor/src/app';
import {
  apiKeyFor,
  IMAGE_ADAPTERS,
  VIDEO_ADAPTERS,
} from '../../services/platform-executor/src/adapters';
import { POLL_PAST_DEADLINE_CAP_MS } from '../../services/platform-executor/src/engine';
import {
  createKernelTestDb,
  seedUser,
  testId,
  type KernelTestDb,
} from '../kernel/helpers';
import { JobProgressEvent } from '@/shared/contracts/job-progress';

import { progressStreamKey } from '../../services/shared/progress';
import {
  acceptStubJob,
  fakeCache,
  fakeMediaStore,
  fakeTaskBus,
  seedGrant,
  type FakeTaskBusHarness,
} from './helpers';

const EXECUTOR_URL = 'https://platform-executor.test';

describe('platform-executor service (W1-E push lanes)', () => {
  let db: KernelTestDb;
  let userId: string;
  let bus: FakeTaskBusHarness;
  let media: ReturnType<typeof fakeMediaStore>;

  beforeEach(async () => {
    ({ db } = await createKernelTestDb());
    userId = await seedUser(db);
    await seedGrant(db, userId);
    bus = fakeTaskBus();
    media = fakeMediaStore();
  });

  function makeApp(overrides: Partial<ExecutorDeps> = {}) {
    return createExecutorApp({
      db,
      media: media.store,
      taskBus: bus.bus,
      imageAdapters: IMAGE_ADAPTERS,
      videoAdapters: VIDEO_ADAPTERS,
      apiKeyFor: (slug) => apiKeyFor(slug, {} as NodeJS.ProcessEnv),
      executorBaseUrl: EXECUTOR_URL,
      ...overrides,
    });
  }

  /** accept 一单并返回派发引用(受理事务已内建 PENDING attempt)。 */
  async function acceptWithAttempt(opts: {
    mediaType?: 'image' | 'video';
    prompt?: string;
    deadlineMs?: number;
    input?: Record<string, unknown>;
  } = {}) {
    const job = await acceptStubJob(db, userId, opts);
    const [attempt] = await db
      .select({
        id: schema.jobAttempt.id,
        dispatchState: schema.jobAttempt.dispatchState,
      })
      .from(schema.jobAttempt)
      .where(eq(schema.jobAttempt.jobId, job.id));
    expect(attempt.dispatchState).toBe('PENDING');
    return {
      job,
      ref: { jobId: job.id, attemptId: attempt.id, generation: 0 },
    };
  }

  const post = (
    app: ReturnType<typeof makeApp>,
    path: string,
    payload: unknown
  ) =>
    app.request(path, {
      method: 'POST',
      body: JSON.stringify(payload),
      headers: { 'content-type': 'application/json' },
    });

  const readJob = async (jobId: string) => {
    const [row] = await db
      .select()
      .from(schema.job)
      .where(eq(schema.job.id, jobId));
    return row;
  };
  const readAttempt = async (attemptId: string) => {
    const [row] = await db
      .select()
      .from(schema.jobAttempt)
      .where(eq(schema.jobAttempt.id, attemptId));
    return row;
  };

  // 探针带发布标识:executor 是三条部署面里唯一没有人肉入口的那条,
  // 「它到底更新了没有」只能靠这两个字段问出来(注入见 cloudbuild.yaml
  // 的 --update-env-vars)。
  it.each(['/healthz', '/livez'])(
    '%s responds 200 without a database',
    async (path) => {
      vi.stubEnv('RELEASE_SHA', 'abc123');
      vi.stubEnv('MIGRATION_JOURNAL_HASH', 'journal-sha256');
      try {
        const app = createExecutorApp({ db: null });
        const res = await app.request(path);
        expect(res.status).toBe(200);
        expect(await res.json()).toMatchObject({
          ok: true,
          service: 'platform-executor',
          releaseSha: 'abc123',
          migrationJournalHash: 'journal-sha256',
        });
      } finally {
        vi.unstubAllEnvs();
      }
    }
  );

  it('unconfigured deps: task endpoints answer 503 so Cloud Tasks retries (never a fake 2xx)', async () => {
    const app = createExecutorApp({ db: null });
    for (const path of ['/tasks/dispatch-attempt', '/tasks/poll-attempt', '/reconcile']) {
      const res = await app.request(path, { method: 'POST', body: '{}' });
      expect(res.status).toBe(503);
    }
  });

  it('malformed payloads are deterministic 400s (E-21)', async () => {
    const app = makeApp();
    for (const bad of [
      {},
      { jobId: 'j' },
      { jobId: 'j', attemptId: 'a', generation: -1 },
      { jobId: 'j', attemptId: 'a', generation: 1.5 },
    ]) {
      const res = await post(app, '/tasks/dispatch-attempt', bad);
      expect(res.status).toBe(400);
    }
    const unknown = await post(app, '/tasks/dispatch-attempt', {
      jobId: 'nope',
      attemptId: 'nope',
      generation: 0,
    });
    expect(unknown.status).toBe(400);
    expect((await unknown.json()).error).toBe('unknown_attempt');
  });

  it('kernel.die_now: hard exit after claim, before any side effect — lease held, takeover reachable (Push-R3)', async () => {
    // fake exit 用 throw 模拟进程终止的控制流中断(真实路径是
    // process.exit,连接 RST → Cloud Tasks 记投递失败并重试)。
    const exits: number[] = [];
    const app = makeApp({
      dieNow: () => true,
      exit: (code: number): never => {
        exits.push(code);
        throw new Error('fake process.exit');
      },
    });
    const { job, ref } = await acceptWithAttempt();

    const res = await post(app, '/tasks/dispatch-attempt', ref);
    // 车道外的意外 → 503(taskEndpoint 的 catch),队列按退避重试。
    expect(res.status).toBe(503);
    expect(exits).toEqual([1]);

    // die 发生在 claim 之后、任何供应商副作用之前:租约在持,零执行痕迹。
    const attempt = await readAttempt(ref.attemptId);
    expect(attempt.dispatchState).toBe('DISPATCHING');
    expect(attempt.dispatchLeaseToken).not.toBeNull();
    expect((await readJob(job.id)).state).not.toBe('SUCCEEDED');
    const captures = await db
      .select()
      .from(schema.creditReservationEntry)
      .where(eq(schema.creditReservationEntry.entryType, 'capture'));
    expect(captures).toHaveLength(0);

    // flag 关闭后的重投递:租约仍在持 → 503 lease_held(不终结重试链,
    // 租约过期后的投递完成 E-14 接管 —— 接管语义本身由 dispatch.test 覆盖)。
    const alive = makeApp();
    const retry = await post(alive, '/tasks/dispatch-attempt', ref);
    expect(retry.status).toBe(503);
    expect((await retry.json()).error).toBe('lease_held');
  });

  it('image lane: one delivery runs generate→persist→settle; replays are absorbed exactly-once (E-13/E-32)', async () => {
    const app = makeApp();
    const { job, ref } = await acceptWithAttempt();

    const first = await post(app, '/tasks/dispatch-attempt', ref);
    expect(first.status).toBe(200);
    expect((await first.json()).outcome).toBe('SUCCEEDED');

    // 同一 task 载荷重放 ×3:全部被吸收(2xx 终止重试),零新副作用。
    for (let i = 0; i < 3; i++) {
      const replay = await post(app, '/tasks/dispatch-attempt', ref);
      expect(replay.status).toBe(200);
      expect((await replay.json()).absorbed).toBe(true);
    }

    const jobRow = await readJob(job.id);
    expect(jobRow.state).toBe('SUCCEEDED');
    const attempt = await readAttempt(ref.attemptId);
    expect(attempt.state).toBe('SUCCEEDED');
    expect(attempt.dispatchState).toBe('DISPATCHED');

    // 恰一次三元组:attempt 终态 1 / capture entry 1 / asset 1。
    const captures = await db
      .select()
      .from(schema.creditReservationEntry)
      .where(eq(schema.creditReservationEntry.entryType, 'capture'));
    expect(captures).toHaveLength(1);
    const assets = await db
      .select()
      .from(schema.mediaAsset)
      .where(eq(schema.mediaAsset.jobId, job.id));
    expect(assets).toHaveLength(1);
    expect(assets[0].r2Key).toBe(`gen/${job.id}/a1/o0.png`);
    expect(media.objects.has(assets[0].r2Key)).toBe(true);
    // stub 产的是 1×1 透明 PNG(stub/index.ts 的 PIXEL_PNG_BASE64)。
    // 这两列此前全库为 NULL、前端按 1:1 排;现在从 IHDR 读真值。
    expect(assets[0].width).toBe(1);
    expect(assets[0].height).toBe(1);
  });

  it('image lane: 产物带产品面元信息(prompt/tool/model/参考图),源自 job.input 与 canonical_model_id', async () => {
    const app = makeApp();
    const { job, ref } = await acceptWithAttempt({
      prompt: 'a neon alley',
      input: {
        tool: 'edit-image',
        imageUrls: ['https://cdn.test/source.png'],
        visualReferences: ['https://cdn.test/style.png'],
      },
    });

    expect((await post(app, '/tasks/dispatch-attempt', ref)).status).toBe(200);

    const [asset] = await db
      .select()
      .from(schema.mediaAsset)
      .where(eq(schema.mediaAsset.jobId, job.id));
    const meta = await db
      .select()
      .from(schema.mediaAssetMeta)
      .where(eq(schema.mediaAssetMeta.assetId, asset.id));
    expect(meta).toHaveLength(1);
    expect(meta[0].source).toBe('kernel');
    expect(meta[0].prompt).toBe('a neon alley');
    // 工具 slug 只取 input.tool。**不拿 capability 兜底** —— capability 的值
    // 是 'image.t2i' 这种内核语义,混进来会在 Filters 的 Tool 维造出第三套
    // 命名空间,与工具面 slug 不相交,用户选中就永远 0 结果。
    expect(meta[0].toolSlug).toBe('edit-image');
    expect(meta[0].modelSlug).toBe('stub-pixel'); // = job.canonical_model_id
    // REFERENCES 落 media_asset_meta.input_refs,**不占用 media_asset.lineage**
    // (那是内核侧「父资产 id」槽位,语义不同且挂在一张不可变表上)。
    expect(JSON.parse(meta[0].inputRefs!)).toEqual([
      'https://cdn.test/source.png',
      'https://cdn.test/style.png',
    ]);
    expect(asset.lineage).toBeNull();
  });

  it('prompt 里的 NUL 字节不拖垮 persist:job 结算成功且 meta 落库无 NUL(ex-B1)', async () => {
    /*
     * 这条路径是全仓第一次把「还原后的真 NUL」写进 text 列:jobs.ts 的
     * input 是 z.unknown() 零校验,accept.ts 的 JSON.stringify 把 NUL 转义成
     * 六个字符安全存进 job.input,而 parsePrompt 的 JSON.parse 又把它还原
     * 成真 NUL。PG 的 text 列拒收 0x00(22021),且语句报错后整个事务进入
     * aborted 态 —— 外面的 try/catch 救不回来,连 job_attempt 的 SUCCEEDED
     * 一起回滚,Cloud Tasks 每次重投都以同样方式失败,一个已经花了钱的 job
     * 永远结不了账。
     */
    const app = makeApp();
    const { job, ref } = await acceptWithAttempt({
      prompt: 'clean\u0000prompt',
    });

    const res = await post(app, '/tasks/dispatch-attempt', ref);
    expect(res.status).toBe(200);
    expect((await res.json()).outcome).toBe('SUCCEEDED');
    expect((await readJob(job.id)).state).toBe('SUCCEEDED');
    expect((await readAttempt(ref.attemptId)).state).toBe('SUCCEEDED');

    const [asset] = await db
      .select()
      .from(schema.mediaAsset)
      .where(eq(schema.mediaAsset.jobId, job.id));
    expect(asset).toBeDefined();

    // meta 行必须真的落了(不是被 savepoint 兜底吞掉后留下的空洞),
    // 且里面一个 NUL 字节都没有。
    const [meta] = await db
      .select()
      .from(schema.mediaAssetMeta)
      .where(eq(schema.mediaAssetMeta.assetId, asset.id));
    expect(meta.prompt).toBe('cleanprompt');
    expect(meta.prompt).not.toContain('\u0000');
  });

  it('W2 轨B1:task 端点收尾发布现态快照,终态附 assetRefs;cache 故障不改车道语义(Push-R6)', async () => {
    const cache = fakeCache();
    const app = makeApp({ cache: cache.cache });
    const { job, ref } = await acceptWithAttempt();

    const res = await post(app, '/tasks/dispatch-attempt', ref);
    expect(res.status).toBe(200);
    expect((await res.json()).outcome).toBe('SUCCEEDED');

    const events = cache
      .entries(progressStreamKey(job.id))
      .map((entry) => JobProgressEvent.parse(JSON.parse(entry.fields.json)));
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      jobId: job.id,
      seq: 1,
      kind: 'state',
      state: 'SUCCEEDED',
      assetRefs: [`gen/${job.id}/a1/o0.png`],
    });

    // Push-R6 缝隙:cache 全故障时车道照常打穿(200 SUCCEEDED,DB 权威
    // 不受影响),快照只是静默丢失。
    const broken = fakeCache();
    broken.failOps = true;
    const appBroken = makeApp({ cache: broken.cache });
    const second = await acceptWithAttempt();
    const res2 = await post(appBroken, '/tasks/dispatch-attempt', second.ref);
    expect(res2.status).toBe(200);
    expect((await res2.json()).outcome).toBe('SUCCEEDED');
    expect((await readJob(second.job.id)).state).toBe('SUCCEEDED');
    expect(broken.entries(progressStreamKey(second.job.id))).toEqual([]);
  });

  it('retired provider on an already queued job releases its hold without dispatch', async () => {
    const { job, ref } = await acceptWithAttempt();
    await db.update(schema.modelProviderRoute).set({ providerSlug: 'fal', enabled: true })
      .where(eq(schema.modelProviderRoute.id, job.providerRoute!));
    const keyLookup = vi.fn(() => 'old-fal-key');
    const app = makeApp({ apiKeyFor: keyLookup });
    const res = await post(app, '/tasks/dispatch-attempt', ref);
    expect((await res.json()).outcome).toBe('FAILED(ROUTE_NOT_FOUND)');
    const [reservation] = await db.select().from(schema.creditReservation)
      .where(eq(schema.creditReservation.id, job.reservationId!));
    expect(reservation.state).toBe('RELEASED');
    expect((await readAttempt(ref.attemptId)).providerTaskId).toBeNull();
    expect(keyLookup).not.toHaveBeenCalled();
  });

  it('pre-dispatch gate: missing key settles FAILED + releases the hold, dispatch ledger closes (mustPreserve)', async () => {
    const app = makeApp({ apiKeyFor: () => undefined });
    const { job, ref } = await acceptWithAttempt();

    const res = await post(app, '/tasks/dispatch-attempt', ref);
    expect(res.status).toBe(200);
    expect((await res.json()).outcome).toBe('FAILED(PROVIDER_KEY_MISSING)');

    const jobRow = await readJob(job.id);
    expect(jobRow.state).toBe('FAILED');
    const [reservation] = await db
      .select()
      .from(schema.creditReservation)
      .where(eq(schema.creditReservation.id, job.reservationId!));
    expect(reservation.state).toBe('RELEASED');
    const attempt = await readAttempt(ref.attemptId);
    expect(attempt.state).toBe('FAILED');
    expect(attempt.errorCode).toBe('PROVIDER_KEY_MISSING');
    expect(attempt.providerTaskId).toBeNull(); // 零供应商调用
    expect(attempt.dispatchState).toBe('DISPATCHED');
  });

  it('provider refusal is terminal: FAILED(PROVIDER_REFUSED), no route hopping (§2.4)', async () => {
    const app = makeApp();
    const { job, ref } = await acceptWithAttempt({ prompt: 'fail:refused bad' });
    const res = await post(app, '/tasks/dispatch-attempt', ref);
    expect(res.status).toBe(200);
    // outcome 字符串沿旧 executeJob 形状(小写 kind);账本 errorCode 大写规范。
    expect((await res.json()).outcome).toBe('FAILED(PROVIDER_refused)');
    expect((await readJob(job.id)).state).toBe('FAILED');
    const attempt = await readAttempt(ref.attemptId);
    expect(attempt.errorCode).toBe('PROVIDER_REFUSED');
    expect(attempt.dispatchState).toBe('DISPATCHED');
  });

  it('delivery against a held lease defers with 503 — the retry chain must stay alive for takeover (E-13/E-14/审查 C4)', async () => {
    const app = makeApp();
    const { ref } = await acceptWithAttempt();
    // 手工持一把未过期租约,模拟另一实例在飞(或已崩溃但租约未到期)。
    const claimed = await claimDispatch(db, {
      attemptId: ref.attemptId,
      generation: 0,
      leaseToken: 'other-instance',
      leaseMs: 600_000,
    });
    expect(claimed).not.toBeNull();

    // 2xx 会终结该 task 的重试链:持有者若已死,E-14 的过期接管就永远
    // 等不到投递。必须 5xx 让 Cloud Tasks 按退避继续投。
    const res = await post(app, '/tasks/dispatch-attempt', ref);
    expect(res.status).toBe(503);
    expect((await res.json()).error).toBe('lease_held');
    const attempt = await readAttempt(ref.attemptId);
    expect(attempt.dispatchLeaseToken).toBe('other-instance'); // 原持有者不受扰
    expect(attempt.providerTaskId).toBeNull(); // 零供应商调用

    // 租约过期后,同一重试完成接管(此处 stub image 直接跑完)。
    await db
      .update(schema.jobAttempt)
      .set({ dispatchLeaseUntil: new Date(Date.now() - 1_000) })
      .where(eq(schema.jobAttempt.id, ref.attemptId));
    const takeover = await post(app, '/tasks/dispatch-attempt', ref);
    expect(takeover.status).toBe(200);
    // job 仍 ACCEPTED(前任只领了租约没动 job)→ 新鲜执行直通 SUCCEEDED。
    expect((await takeover.json()).outcome).toBe('SUCCEEDED');
  });

  it('stale-generation delivery is absorbed (E-17: one submission per generation)', async () => {
    const app = makeApp();
    const { ref } = await acceptWithAttempt();
    await db
      .update(schema.jobAttempt)
      .set({
        dispatchGeneration: 1,
        taskName: dispatchTaskId(ref.attemptId, 1),
      })
      .where(eq(schema.jobAttempt.id, ref.attemptId));
    const res = await post(app, '/tasks/dispatch-attempt', ref); // 旧代载荷
    expect(res.status).toBe(200);
    expect((await res.json()).reason).toBe('stale_generation');
  });

  it('video lane: dispatch submits + schedules the first poll task; poll converges to SUCCEEDED (E-25)', async () => {
    const app = makeApp();
    const { job, ref } = await acceptWithAttempt({
      mediaType: 'video',
      prompt: 'delay:0 tiny clip',
    });

    const dispatch = await post(app, '/tasks/dispatch-attempt', ref);
    expect(dispatch.status).toBe(200);
    const dispatchBody = await dispatch.json();
    expect(dispatchBody.outcome).toBe('RUNNING');
    expect(dispatchBody.pollScheduled).toBe(true);

    let attempt = await readAttempt(ref.attemptId);
    expect(attempt.providerTaskId).toMatch(/^stub::/);
    expect(attempt.state).toBe('RUNNING');
    expect(attempt.dispatchState).toBe('DISPATCHED');
    expect((await readJob(job.id)).state).toBe('RUNNING');

    // 续查 task 已按确定性名进入队列,带未来 scheduleAtMs(无进程内等待)。
    const pollId = pollTaskId(ref.attemptId, 0, 1);
    const scheduled = bus.tasks.get(pollId);
    expect(scheduled).toBeDefined();
    expect(scheduled!.url).toBe(`${EXECUTOR_URL}/tasks/poll-attempt`);
    expect(scheduled!.scheduleAtMs).toBeGreaterThan(Date.now());

    // Cloud Tasks 届时投递续查:stub delay:0 已完成 → persist + settle。
    const poll = await post(app, '/tasks/poll-attempt', { ...ref, poll: 1 });
    expect(poll.status).toBe(200);
    const pollBody = await poll.json();
    expect(pollBody.outcome).toBe('SUCCEEDED');
    expect(pollBody.settled).toBe('captured');

    attempt = await readAttempt(ref.attemptId);
    expect(attempt.state).toBe('SUCCEEDED');
    expect(attempt.costUnit).toBe('second');
    expect((await readJob(job.id)).state).toBe('SUCCEEDED');
    const assets = await db
      .select()
      .from(schema.mediaAsset)
      .where(eq(schema.mediaAsset.jobId, job.id));
    expect(assets).toHaveLength(1);
    expect(assets[0].contentType).toBe('video/mp4');

    // 续查重放同样恰一次:job 已终局 → 吸收。
    const replay = await post(app, '/tasks/poll-attempt', { ...ref, poll: 1 });
    expect((await replay.json()).absorbed).toBe(true);
  });

  it('video still in progress: poll schedules the NEXT poll task instead of looping in-process (E-25)', async () => {
    const app = makeApp();
    const { ref } = await acceptWithAttempt({
      mediaType: 'video',
      prompt: 'delay:60000 slow clip', // 60s 后才完成
    });
    await post(app, '/tasks/dispatch-attempt', ref);

    const poll = await post(app, '/tasks/poll-attempt', { ...ref, poll: 1 });
    expect(poll.status).toBe(200);
    const body = await poll.json();
    expect(body.outcome).toBe('still_running');
    expect(body.nextPoll).toBe(2);
    expect(bus.tasks.has(pollTaskId(ref.attemptId, 0, 2))).toBe(true);
  });

  /*
   * 截止后续查(LQW-172):到 deadline_at 供应商仍在排队/在跑时,续查车道
   * 转 RECONCILING(AWAIT_BUDGET_EXHAUSTED) 留可观测信号,但续查链不断 ——
   * 按 pollMaxDelayMs 继续问,出片一个节拍内收回;过硬上限才只交补偿扫描。
   * 事故:LQW-78 验收单 09a1e249 在这个状态停了约 40 分钟才被补偿扫描收回。
   */
  describe('poll past the job deadline (LQW-172)', () => {
    /** 状态可由测试逐步拨动的异步视频适配器。 */
    const scriptedVideoAdapter = (script: {
      status: 'pending' | 'in_progress' | 'completed' | 'failed';
    }): VideoProviderAdapter => ({
      slug: 'stub',
      webhookCapable: false,
      async create() {
        return {
          providerTaskId: `scripted::${crypto.randomUUID().slice(0, 8)}`,
          status: 'pending',
          unsignedUrls: [],
          costUsd: null,
          errorMessage: null,
        };
      },
      async get(providerTaskId) {
        return {
          providerTaskId,
          status: script.status,
          unsignedUrls:
            script.status === 'completed' ? ['https://cdn.test/out.mp4'] : [],
          costUsd: null,
          errorMessage: script.status === 'failed' ? 'provider said no' : null,
        };
      },
      async downloadContent() {
        return new Response(new Uint8Array([0, 0, 0, 8, 102, 114, 101, 101]), {
          headers: { 'content-type': 'video/mp4' },
        });
      },
    });

    const readReservation = async (reservationId: string) => {
      const [row] = await db
        .select()
        .from(schema.creditReservation)
        .where(eq(schema.creditReservation.id, reservationId));
      return row;
    };
    const readEntries = (reservationId: string) =>
      db
        .select()
        .from(schema.creditReservationEntry)
        .where(eq(schema.creditReservationEntry.reservationId, reservationId));
    const readAssets = (jobId: string) =>
      db
        .select()
        .from(schema.mediaAsset)
        .where(eq(schema.mediaAsset.jobId, jobId));

    /** 派发一单视频并把 deadline 拨到过去 overdueMs。 */
    async function dispatchOverdue(
      app: ReturnType<typeof makeApp>,
      overdueMs: number
    ) {
      const { job, ref } = await acceptWithAttempt({
        mediaType: 'video',
        prompt: 'scripted clip',
        input: { duration: 5 },
      });
      const dispatch = await post(app, '/tasks/dispatch-attempt', ref);
      expect((await dispatch.json()).outcome).toBe('RUNNING');
      await db
        .update(schema.job)
        .set({ deadlineAt: new Date(Date.now() - overdueMs) })
        .where(eq(schema.job.id, job.id));
      return { job, ref };
    }

    it('parks RECONCILING(AWAIT_BUDGET_EXHAUSTED) but schedules the next poll at the capped cadence', async () => {
      const script = { status: 'in_progress' as const };
      const app = makeApp({ videoAdapters: { stub: scriptedVideoAdapter(script) } });
      const { job, ref } = await dispatchOverdue(app, 1_000);

      const before = Date.now();
      const poll = await post(app, '/tasks/poll-attempt', { ...ref, poll: 1 });
      expect(poll.status).toBe(200);
      const body = await poll.json();
      expect(body.outcome).toBe('RECONCILING(AWAIT_BUDGET_EXHAUSTED)');
      expect(body.nextPoll).toBe(2);

      const jobRow = await readJob(job.id);
      expect(jobRow.state).toBe('RECONCILING');
      expect(jobRow.errorCode).toBe('AWAIT_BUDGET_EXHAUSTED'); // 可观测信号保留

      // ① 已排下一次续查,延迟 = pollMaxDelayMs(30s)。
      const next = bus.tasks.get(pollTaskId(ref.attemptId, 0, 2));
      expect(next).toBeDefined();
      expect(next!.scheduleAtMs! - before).toBeGreaterThanOrEqual(30_000);
      expect(next!.scheduleAtMs! - Date.now()).toBeLessThanOrEqual(30_000);

      // 仍在跑:链条继续自我延续。
      const again = await post(app, '/tasks/poll-attempt', { ...ref, poll: 2 });
      expect((await again.json()).nextPoll).toBe(3);
      expect(bus.tasks.has(pollTaskId(ref.attemptId, 0, 3))).toBe(true);
      expect((await readJob(job.id)).state).toBe('RECONCILING');
    });

    it('② output arriving while parked settles SUCCEEDED with CAPTURED == HELD', async () => {
      const script: { status: 'in_progress' | 'completed' } = {
        status: 'in_progress',
      };
      const app = makeApp({ videoAdapters: { stub: scriptedVideoAdapter(script) } });
      const { job, ref } = await dispatchOverdue(app, 1_000);
      await post(app, '/tasks/poll-attempt', { ...ref, poll: 1 });
      expect((await readJob(job.id)).state).toBe('RECONCILING');
      const held = await readReservation(job.reservationId!);
      expect(held.state).toBe('HELD');

      script.status = 'completed';
      const poll = await post(app, '/tasks/poll-attempt', { ...ref, poll: 2 });
      expect(poll.status).toBe(200);
      const body = await poll.json();
      expect(body.outcome).toBe('SUCCEEDED');
      expect(body.settled).toBe('captured');

      expect((await readJob(job.id)).state).toBe('SUCCEEDED');
      const reservation = await readReservation(job.reservationId!);
      expect(reservation.state).toBe('CAPTURED');
      const capture = (await readEntries(job.reservationId!)).filter(
        (e) => e.entryType === 'capture'
      );
      expect(capture).toHaveLength(1);
      expect(capture[0].credits).toBe(held.credits);
      expect(capture[0].credits).toBe(job.creditsCharged);
      expect(await readAssets(job.id)).toHaveLength(1);
      const attempt = await readAttempt(ref.attemptId);
      expect(attempt.state).toBe('SUCCEEDED');
      expect(attempt.costQuantity).toBe(5);
    });

    it('③ provider failure while parked settles FAILED and RELEASES the hold', async () => {
      const script: { status: 'in_progress' | 'failed' } = {
        status: 'in_progress',
      };
      const app = makeApp({ videoAdapters: { stub: scriptedVideoAdapter(script) } });
      const { job, ref } = await dispatchOverdue(app, 1_000);
      await post(app, '/tasks/poll-attempt', { ...ref, poll: 1 });

      script.status = 'failed';
      const poll = await post(app, '/tasks/poll-attempt', { ...ref, poll: 2 });
      expect((await poll.json()).outcome).toBe('FAILED(failed)');
      const jobRow = await readJob(job.id);
      expect(jobRow.state).toBe('FAILED');
      expect(jobRow.errorCode).toBe('PROVIDER_FAILED');
      expect((await readReservation(job.reservationId!)).state).toBe(
        'RELEASED'
      );
      expect(await readAssets(job.id)).toHaveLength(0);
    });

    it('④ past the hard cap: no further poll is scheduled, the job is left to the reconciler', async () => {
      const script = { status: 'in_progress' as const };
      const app = makeApp({ videoAdapters: { stub: scriptedVideoAdapter(script) } });
      const { job, ref } = await dispatchOverdue(
        app,
        POLL_PAST_DEADLINE_CAP_MS + 1_000
      );

      const poll = await post(app, '/tasks/poll-attempt', { ...ref, poll: 1 });
      const body = await poll.json();
      expect(body.outcome).toBe('RECONCILING(AWAIT_BUDGET_EXHAUSTED)');
      expect(body.nextPoll).toBeNull();
      expect(bus.tasks.has(pollTaskId(ref.attemptId, 0, 2))).toBe(false);
      const jobRow = await readJob(job.id);
      expect(jobRow.state).toBe('RECONCILING');
      expect(jobRow.errorCode).toBe('AWAIT_BUDGET_EXHAUSTED');

      // 过上限的迟到续查(例如 Cloud Tasks 重投)同样不再延续链条。
      const late = await post(app, '/tasks/poll-attempt', { ...ref, poll: 2 });
      expect((await late.json()).reason).toBe('past_deadline_cap');
      expect(bus.tasks.has(pollTaskId(ref.attemptId, 0, 3))).toBe(false);
      expect((await readReservation(job.reservationId!)).state).toBe('HELD');
    });

    it('other RECONCILING reasons stay absorbed and are left to the reconciler', async () => {
      const script = { status: 'completed' as const };
      const app = makeApp({ videoAdapters: { stub: scriptedVideoAdapter(script) } });
      const { job, ref } = await dispatchOverdue(app, 1_000);
      for (const errorCode of [
        'POLL_PROVIDER_ERROR',
        'DISPATCH_UNKNOWN_OUTCOME',
        'PROVIDER_NOT_IMPLEMENTED',
        'PROVIDER_KEY_MISSING',
        'RECONCILER_ADOPTED',
      ]) {
        await db
          .update(schema.job)
          .set({ state: 'RECONCILING', errorCode })
          .where(eq(schema.job.id, job.id));
        const poll = await post(app, '/tasks/poll-attempt', { ...ref, poll: 1 });
        const body = await poll.json();
        expect(body.absorbed).toBe(true);
        expect(body.reason).toBe('job_not_running');
        expect((await readJob(job.id)).state).toBe('RECONCILING');
      }
      expect(await readAssets(job.id)).toHaveLength(0);
    });

    it('poll lane and reconciler collecting the same parked job settle exactly once with one asset', async () => {
      const script: { status: 'in_progress' | 'completed' } = {
        status: 'in_progress',
      };
      const app = makeApp({ videoAdapters: { stub: scriptedVideoAdapter(script) } });
      // 超过 2 分钟宽限:补偿扫描也会把它捞出来。
      const { job, ref } = await dispatchOverdue(app, 300_000);
      await post(app, '/tasks/poll-attempt', { ...ref, poll: 1 });
      expect((await readJob(job.id)).state).toBe('RECONCILING');

      script.status = 'completed';
      const [poll, reconcile] = await Promise.all([
        post(app, '/tasks/poll-attempt', { ...ref, poll: 2 }),
        post(app, '/reconcile', {}),
      ]);
      expect(poll.status).toBe(200);
      expect(reconcile.status).toBe(200);

      expect((await readJob(job.id)).state).toBe('SUCCEEDED');
      expect((await readReservation(job.reservationId!)).state).toBe(
        'CAPTURED'
      );
      const entries = await readEntries(job.reservationId!);
      expect(entries.filter((e) => e.entryType === 'capture')).toHaveLength(1);
      expect(entries.filter((e) => e.entryType === 'release')).toHaveLength(0);
      expect(await readAssets(job.id)).toHaveLength(1);
      // 积分只扣一次。
      const grants = await db
        .select({ remaining: schema.credit.remainingCredits })
        .from(schema.credit)
        .where(eq(schema.credit.ownerId, userId));
      expect(grants.reduce((s, g) => s + g.remaining, 0)).toBe(
        17_680 - job.creditsCharged
      );
    });

    it('reconciler collecting an organization job stores the asset as owner_type=organization', async () => {
      const orgId = testId('org');
      await db
        .insert(schema.organization)
        .values({ id: orgId, name: 'Probe Team', slug: orgId });
      await db.insert(schema.member).values({
        id: testId('member'),
        organizationId: orgId,
        userId,
        role: 'owner',
      });
      await db.insert(schema.credit).values({
        id: testId('grant'),
        userId,
        ownerType: 'organization',
        ownerId: orgId,
        transactionNo: testId('txn'),
        transactionType: 'grant',
        status: 'active',
        credits: 17_680,
        remainingCredits: 17_680,
      });
      const accepted = await acceptJob(db, {
        ownerType: 'organization',
        ownerId: orgId,
        createdByUserId: userId,
        idempotencyKey: testId('idem'),
        capability: 'video.t2v',
        canonicalModelId: 'stub-clip',
        input: { prompt: 'team clip', duration: 5 },
      });
      if (accepted.outcome !== 'accepted') throw new Error(accepted.outcome);
      const job = accepted.job;
      const [attemptRow] = await db
        .select({ id: schema.jobAttempt.id })
        .from(schema.jobAttempt)
        .where(eq(schema.jobAttempt.jobId, job.id));
      const ref = { jobId: job.id, attemptId: attemptRow.id, generation: 0 };

      const script: { status: 'in_progress' | 'completed' } = {
        status: 'in_progress',
      };
      const app = makeApp({ videoAdapters: { stub: scriptedVideoAdapter(script) } });
      const dispatch = await post(app, '/tasks/dispatch-attempt', ref);
      expect((await dispatch.json()).outcome).toBe('RUNNING');
      await db
        .update(schema.job)
        .set({ deadlineAt: new Date(Date.now() - 300_000) })
        .where(eq(schema.job.id, job.id));

      script.status = 'completed';
      const body = await (await post(app, '/reconcile', {})).json();
      expect(body.adoption.repaired).toBe(1);
      expect((await readJob(job.id)).state).toBe('SUCCEEDED');
      const assets = await readAssets(job.id);
      expect(assets).toHaveLength(1);
      expect(assets[0].ownerType).toBe('organization');
      expect(assets[0].ownerId).toBe(orgId);
      expect((await readAttempt(ref.attemptId)).costQuantity).toBe(5);
      expect((await readReservation(job.reservationId!)).state).toBe(
        'CAPTURED'
      );
    });
  });

  it('video with taskBus unconfigured: 503 BEFORE start-CAS and provider call — retries stay harmless until config lands (E-10/审查 C6)', async () => {
    const app = makeApp({ taskBus: null });
    const { job, ref } = await acceptWithAttempt({
      mediaType: 'video',
      prompt: 'delay:0 tiny clip',
    });
    // 连投三次:每次都在消耗 start-CAS 之前退回,job 永远停在 ACCEPTED
    // (此前的缺陷:第二次投递读到 DISPATCHING 走接管分支把 job park 死)。
    for (let i = 0; i < 3; i++) {
      const res = await post(app, '/tasks/dispatch-attempt', ref);
      expect(res.status).toBe(503);
    }
    expect((await readJob(job.id)).state).toBe('ACCEPTED');
    const attempt = await readAttempt(ref.attemptId);
    expect(attempt.dispatchState).toBe('ENQUEUED'); // 回投递可再认领
    expect(attempt.providerTaskId).toBeNull(); // 零供应商副作用

    // 配置修复后,同一 task 的下一次投递自然续跑到底。
    const healed = makeApp();
    const res = await post(healed, '/tasks/dispatch-attempt', ref);
    expect(res.status).toBe(200);
    expect((await res.json()).outcome).toBe('RUNNING');
  });

  it('unknown adapter exceptions are outcome-unknown: stranded to adoption, never a terminal refund (E-10/审查 C1)', async () => {
    const app = makeApp({
      imageAdapters: {
        stub: {
          slug: 'stub',
          async generate() {
            throw new TypeError('fetch failed: socket hang up');
          },
        },
      },
      timing: { imageRetryDelayMs: 1, imageTimeoutMs: 2_000 },
    });
    const { job, ref } = await acceptWithAttempt();
    const res = await post(app, '/tasks/dispatch-attempt', ref);
    expect(res.status).toBe(200);
    expect((await res.json()).stranded).toBe(true);

    // 网络层爆炸 ≠ 供应商终局裁决:不 FAILED、不退款,交 adoption 问权威。
    const jobRow = await readJob(job.id);
    expect(jobRow.state).toBe('RUNNING');
    const [reservation] = await db
      .select()
      .from(schema.creditReservation)
      .where(eq(schema.creditReservation.id, job.reservationId!));
    expect(reservation.state).toBe('HELD');
    const attempt = await readAttempt(ref.attemptId);
    expect(attempt.state).not.toBe('FAILED');
    expect(attempt.dispatchState).toBe('DISPATCHED'); // 派发面收口,无重投递
  });

  it('takeover of a persisted-but-unsettled attempt completes the settlement instead of parking (E-41/审查 C2)', async () => {
    const app = makeApp();
    const { job, ref } = await acceptWithAttempt();
    // 前任:persist 事务已提交(attempt=SUCCEEDED+资产行),settle 前死亡,
    // 租约已过期;job 停在 RUNNING。
    await db
      .update(schema.job)
      .set({ state: 'RUNNING' })
      .where(eq(schema.job.id, job.id));
    await db
      .update(schema.jobAttempt)
      .set({
        state: 'SUCCEEDED',
        dispatchState: 'DISPATCHING',
        dispatchLeaseToken: 'dead-instance',
        dispatchLeaseUntil: new Date(Date.now() - 1_000),
      })
      .where(eq(schema.jobAttempt.id, ref.attemptId));
    await db.insert(schema.mediaAsset).values({
      id: testId('asset'),
      jobId: job.id,
      ownerType: 'user',
      ownerId: userId,
      r2Key: `gen/${job.id}/a1/o0.png`,
      contentType: 'image/png',
      bytes: 68,
      state: 'STORED',
    });

    const res = await post(app, '/tasks/dispatch-attempt', ref);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.repaired).toBe(true);
    expect(body.settled).toBe('captured'); // 补结算,不是退款

    expect((await readJob(job.id)).state).toBe('SUCCEEDED');
    const [reservation] = await db
      .select()
      .from(schema.creditReservation)
      .where(eq(schema.creditReservation.id, job.reservationId!));
    expect(reservation.state).toBe('CAPTURED');
  });

  /**
   * 图生图总闸(W4 Edit Image)。
   *
   * 立此门禁的由来:同步图像车道曾把派发入参写死成 `{prompt, n: 1}`,
   * job.input 里的输入图被整体丢弃。后果不是报错而是**静默错误** ——
   * Edit/Variations/Expand/Upscale 等 8 个图生图面会退化成「按 prompt
   * 另画一张」,产出与用户上传的图毫无关系却判为 SUCCEEDED。
   *
   * 这类缺陷躲得过一切静态断言(路由可达/控件存在/表单字段齐全),只能靠
   * 「适配器实际收到了什么」来证伪。stub 适配器把入参回显进 responseMeta,
   * 于是这条断言不需要任何真实供应商密钥。
   */
  describe('图生图入参必须抵达适配器(静默错误防线)', () => {
    const SOURCE = 'https://assets.example.com/source-photo.png';
    const EXTRA = 'https://assets.example.com/extra-reference.png';

    async function dispatchAndReadMeta(input: Record<string, unknown>) {
      const app = makeApp();
      const { job, ref } = await acceptWithAttempt({ input });
      const res = await post(app, '/tasks/dispatch-attempt', ref);
      expect(res.status).toBe(200);
      const [attempt] = await db
        .select({ snapshot: schema.jobAttempt.responseSnapshot })
        .from(schema.jobAttempt)
        .where(eq(schema.jobAttempt.jobId, job.id));
      return JSON.parse(attempt.snapshot ?? '{}') as {
        receivedImageUrls?: string[];
        receivedN?: number;
      };
    }

    it('输入图按序透传给适配器(camel 形)', async () => {
      const meta = await dispatchAndReadMeta({ imageUrls: [SOURCE, EXTRA] });
      // 首个必须是待编辑主图 —— 顺序即语义,乱序会编辑错图。
      expect(meta?.receivedImageUrls).toEqual([SOURCE, EXTRA]);
    });

    it('输入图按序透传给适配器(snake 形,对齐供应商契约)', async () => {
      const meta = await dispatchAndReadMeta({ image_urls: [SOURCE] });
      expect(meta?.receivedImageUrls).toEqual([SOURCE]);
    });

    it('单数 imageUrl 折叠成单元素数组', async () => {
      const meta = await dispatchAndReadMeta({ imageUrl: SOURCE });
      expect(meta?.receivedImageUrls).toEqual([SOURCE]);
    });

    it('纯 t2i 不带图时保持空 —— 不给文生图模型塞未知字段', async () => {
      const meta = await dispatchAndReadMeta({});
      expect(meta?.receivedImageUrls).toEqual([]);
    });

    it('张数不再被写死为 1', async () => {
      const meta = await dispatchAndReadMeta({ imageCount: 4 });
      expect(meta?.receivedN).toBe(4);
    });

    it('畸形张数被夹住,不放大扣费', async () => {
      const meta = await dispatchAndReadMeta({ imageCount: 999 });
      // 上限 8,与 accept.ts 的 MAX_BILLABLE_IMAGE_COUNT 同值 —— 分叉就是
      // 「按 A 张收钱、按 B 张下发」。
      expect(meta?.receivedN).toBe(8);
    });

    /*
     * 2026-08-16 Image Upscale 线上首测抓出:前置闸「必须有 prompt」把所有
     * **没有提示词输入框**的面(超分/换脸/多视图/相机角度,以及 prompt 标
     * Optional 的扩图/换背景)一律判 INVALID_INPUT —— 供应商一次都没调用过,
     * 用户只看到「生成失败,请稍后再试」。判据改为「带源图 ⇒ prompt 可空」。
     */
    it('带源图时空 prompt 照常派发(没有提示词输入框的那批工具面)', async () => {
      const app = makeApp();
      const { job, ref } = await acceptWithAttempt({
        prompt: '',
        input: { imageUrls: [SOURCE] },
      });
      const res = await post(app, '/tasks/dispatch-attempt', ref);
      expect(res.status).toBe(200);
      expect((await readJob(job.id)).state).toBe('SUCCEEDED');
    });

    it('无源图的纯生成,空 prompt 仍判 INVALID_INPUT', async () => {
      const app = makeApp();
      const { job, ref } = await acceptWithAttempt({ prompt: '' });
      const res = await post(app, '/tasks/dispatch-attempt', ref);
      expect(res.status).toBe(200);
      expect((await readJob(job.id)).state).toBe('FAILED');
      expect((await readAttempt(ref.attemptId)).errorCode).toBe(
        'INVALID_INPUT'
      );
    });
  });

  describe('async image lane (usesAsyncLane 谓词,Modal ComfyUI PoC 形态)', () => {
    /**
     * Modal 形的异步图像供应商 fake:只注册异步形(imageAdapters 置空)
     * 即触发形状谓词 —— image job 走 create/poll/download 三段线,回
     * image/png 产物。record 收集 opts.baseUrl 断言注入链路。
     */
    const asyncPngAdapter = (record?: {
      baseUrls: (string | undefined)[];
    }): VideoProviderAdapter => ({
      slug: 'stub',
      webhookCapable: false,
      async create(_request, opts) {
        record?.baseUrls.push(opts.baseUrl);
        return {
          providerTaskId: `async-img::${crypto.randomUUID().slice(0, 8)}`,
          status: 'pending',
          unsignedUrls: [],
          costUsd: null,
          errorMessage: null,
        };
      },
      async get(providerTaskId, opts) {
        record?.baseUrls.push(opts.baseUrl);
        return {
          providerTaskId,
          status: 'completed',
          unsignedUrls: ['modal://out/0'],
          costUsd: null,
          errorMessage: null,
        };
      },
      async downloadContent(_snapshot, opts) {
        record?.baseUrls.push(opts.baseUrl);
        return new Response(
          new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
          { headers: { 'content-type': 'image/png' } }
        );
      },
    });

    it('an image job routed to an async-only provider takes the async lane end to end (蓝图 05-13 B.4①)', async () => {
      const record = { baseUrls: [] as (string | undefined)[] };
      const app = makeApp({
        imageAdapters: {}, // stub 只剩异步形注册 → usesAsyncLane=true
        videoAdapters: { stub: asyncPngAdapter(record) },
        providerBaseUrlFor: (slug) =>
          slug === 'stub' ? 'https://modal.test' : undefined,
      });
      const { job, ref } = await acceptWithAttempt(); // image.t2i / stub-pixel

      const dispatch = await post(app, '/tasks/dispatch-attempt', ref);
      expect(dispatch.status).toBe(200);
      const dispatchBody = await dispatch.json();
      expect(dispatchBody.outcome).toBe('RUNNING');
      expect(dispatchBody.pollScheduled).toBe(true);

      let attempt = await readAttempt(ref.attemptId);
      expect(attempt.providerTaskId).toMatch(/^async-img::/);
      expect((await readJob(job.id)).state).toBe('RUNNING');
      expect(bus.tasks.has(pollTaskId(ref.attemptId, 0, 1))).toBe(true);

      const poll = await post(app, '/tasks/poll-attempt', { ...ref, poll: 1 });
      expect(poll.status).toBe(200);
      const pollBody = await poll.json();
      expect(pollBody.outcome).toBe('SUCCEEDED');
      expect(pollBody.settled).toBe('captured');

      attempt = await readAttempt(ref.attemptId);
      expect(attempt.state).toBe('SUCCEEDED');
      expect(attempt.costUnit).toBe('image'); // 按张计量,非 'second'
      expect(attempt.costQuantity).toBe(1);
      expect(attempt.providerCostUsd).toBeNull(); // 估算回退语义
      expect((await readJob(job.id)).state).toBe('SUCCEEDED');

      const assets = await db
        .select()
        .from(schema.mediaAsset)
        .where(eq(schema.mediaAsset.jobId, job.id));
      expect(assets).toHaveLength(1);
      expect(assets[0].contentType).toBe('image/png');
      expect(assets[0].r2Key).toMatch(/\.png$/); // extForVideo 图像映射
      expect(assets[0].durationMs).toBeNull();
      /*
       * 这个 fake 只回 8 字节 PNG 签名、没有 IHDR —— 正好钉住宽高探测的
       * 「永不抛」契约:头被截断时只能回 null,绝不能因此炸掉 persist
       * (字节已在 R2、钱已经花掉,一次 throw 就是这个 job 永远结不了账)。
       */
      expect(assets[0].width).toBeNull();
      expect(assets[0].height).toBeNull();
      // 异步线的元信息同样走 persistVideoOutput 的内部重查(§4.4 方案 A)。
      const [asyncMeta] = await db
        .select()
        .from(schema.mediaAssetMeta)
        .where(eq(schema.mediaAssetMeta.assetId, assets[0].id));
      expect(asyncMeta.modelSlug).toBe('stub-pixel');
      expect(asyncMeta.source).toBe('kernel');

      // baseUrl 注入链路:create/get/downloadContent 三段都拿到部署基址。
      expect(record.baseUrls).toEqual([
        'https://modal.test',
        'https://modal.test',
        'https://modal.test',
      ]);
    });

    it('async-image with taskBus unconfigured: 503 BEFORE start-CAS — the provider-aware static gate (审查 C6 扩展)', async () => {
      const app = makeApp({
        taskBus: null,
        imageAdapters: {},
        videoAdapters: { stub: asyncPngAdapter() },
      });
      const { job, ref } = await acceptWithAttempt();
      for (let i = 0; i < 3; i++) {
        const res = await post(app, '/tasks/dispatch-attempt', ref);
        expect(res.status).toBe(503);
      }
      expect((await readJob(job.id)).state).toBe('ACCEPTED');
      const attempt = await readAttempt(ref.attemptId);
      expect(attempt.dispatchState).toBe('ENQUEUED');
      expect(attempt.providerTaskId).toBeNull(); // 零供应商副作用
    });

    it('adoption asks the provider for an async-image outcome instead of the operator lane (shape-driven adapter pick)', async () => {
      const app = makeApp({
        imageAdapters: {},
        videoAdapters: { stub: asyncPngAdapter() },
      });
      const { job, ref } = await acceptWithAttempt();
      const dispatch = await post(app, '/tasks/dispatch-attempt', ref);
      expect((await dispatch.json()).outcome).toBe('RUNNING');

      // 续查链死亡 + job 超期:收养线必须能向供应商问权威结局并补收敛
      // (此前 image mediaType 会掉 operator 面)。
      await db
        .update(schema.job)
        .set({ deadlineAt: new Date(Date.now() - 300_000) })
        .where(eq(schema.job.id, job.id));

      const body = await (await post(app, '/reconcile', {})).json();
      expect(body.adoption.repaired).toBe(1);
      expect((await readJob(job.id)).state).toBe('SUCCEEDED');
      const attempt = await readAttempt(ref.attemptId);
      expect(attempt.state).toBe('SUCCEEDED');
      expect(attempt.costUnit).toBe('image'); // reconciler persist 同样按张计量
      const [reservation] = await db
        .select()
        .from(schema.creditReservation)
        .where(eq(schema.creditReservation.id, job.reservationId!));
      expect(reservation.state).toBe('CAPTURED');
    });
  });

  describe('/reconcile', () => {
    it('torn dispatch heals: due PENDING attempts are (re)built without manual intervention (E-30 shape)', async () => {
      const app = makeApp();
      const { ref } = await acceptWithAttempt();
      // 模拟「受理提交后进程死亡」:无内联入队,补偿资格时间拨到现在。
      await db
        .update(schema.jobAttempt)
        .set({ nextDispatchAt: new Date(Date.now() - 1_000) })
        .where(eq(schema.jobAttempt.id, ref.attemptId));

      const res = await post(app, '/reconcile', {});
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.dispatch.pendingSeen).toBe(1);
      expect(body.dispatch.enqueued).toBe(1);

      const attempt = await readAttempt(ref.attemptId);
      expect(attempt.dispatchState).toBe('ENQUEUED');
      expect(bus.tasks.has(dispatchTaskId(ref.attemptId, 0))).toBe(true);
    });

    it('redrive is gated on taskExists=false, bumps generation exactly once (E-16/E-17/E-28)', async () => {
      const app = makeApp();
      const { ref } = await acceptWithAttempt();
      await markEnqueued(db, {
        attemptId: ref.attemptId,
        taskName: dispatchTaskId(ref.attemptId, 0),
      });
      // 超 SLO:enqueued_at 拨到 11 分钟前。
      await db
        .update(schema.jobAttempt)
        .set({ enqueuedAt: new Date(Date.now() - 660_000) })
        .where(eq(schema.jobAttempt.id, ref.attemptId));

      // task 仍在队列(fake bus 里存在)→ 绝不递增(E-28)。
      bus.tasks.set(dispatchTaskId(ref.attemptId, 0), {
        taskId: dispatchTaskId(ref.attemptId, 0),
        url: 'x',
        payload: {},
      });
      let body = await (await post(app, '/reconcile', {})).json();
      expect(body.dispatch.redriveSkippedTaskAlive).toBe(1);
      expect((await readAttempt(ref.attemptId)).dispatchGeneration).toBe(0);

      // task 确认死亡(从队列消失)→ generation+1 换名重建,同轮补建。
      bus.tasks.delete(dispatchTaskId(ref.attemptId, 0));
      body = await (await post(app, '/reconcile', {})).json();
      expect(body.dispatch.redriven).toBe(1);
      expect(body.dispatch.enqueued).toBe(1);
      const attempt = await readAttempt(ref.attemptId);
      expect(attempt.dispatchGeneration).toBe(1);
      expect(attempt.dispatchState).toBe('ENQUEUED');
      expect(attempt.taskName).toBe(dispatchTaskId(ref.attemptId, 1));
      expect(bus.tasks.has(dispatchTaskId(ref.attemptId, 1))).toBe(true);
    });

    it('releases expired DISPATCHING leases (E-27) and leaves live leases alone', async () => {
      const app = makeApp();
      const { ref } = await acceptWithAttempt();
      await claimDispatch(db, {
        attemptId: ref.attemptId,
        generation: 0,
        leaseToken: 'crashed-instance',
        leaseMs: 600_000,
      });

      // 活租约:不动。
      let body = await (await post(app, '/reconcile', {})).json();
      expect(body.dispatch.leasesReleased).toBe(0);

      await db
        .update(schema.jobAttempt)
        .set({ dispatchLeaseUntil: new Date(Date.now() - 1_000) })
        .where(eq(schema.jobAttempt.id, ref.attemptId));
      body = await (await post(app, '/reconcile', {})).json();
      expect(body.dispatch.leasesReleased).toBe(1);
      expect((await readAttempt(ref.attemptId)).dispatchState).toBe('ENQUEUED');
    });

    it('adoption repairs a persisted-but-unsettled image job instead of refunding it (E-41/审查 C2)', async () => {
      const app = makeApp();
      const { job, ref } = await acceptWithAttempt();
      // persist 已提交、settle 未发生、无活租约、job 超期:收养必须补
      // 结算(此前缺陷:image 无 providerTaskId → EXPIRED_NO_ATTEMPT
      // 退款,用户白拿资产)。
      await db
        .update(schema.job)
        .set({ state: 'RUNNING', deadlineAt: new Date(Date.now() - 300_000) })
        .where(eq(schema.job.id, job.id));
      await db
        .update(schema.jobAttempt)
        .set({ state: 'SUCCEEDED' })
        .where(eq(schema.jobAttempt.id, ref.attemptId));
      await db.insert(schema.mediaAsset).values({
        id: testId('asset'),
        jobId: job.id,
        ownerType: 'user',
        ownerId: userId,
        r2Key: `gen/${job.id}/a1/o0.png`,
        contentType: 'image/png',
        bytes: 68,
        state: 'STORED',
      });

      const body = await (await post(app, '/reconcile', {})).json();
      expect(body.adoption.repaired).toBe(1);
      expect((await readJob(job.id)).state).toBe('SUCCEEDED');
      const [reservation] = await db
        .select()
        .from(schema.creditReservation)
        .where(eq(schema.creditReservation.id, job.reservationId!));
      expect(reservation.state).toBe('CAPTURED'); // 补结算而非 RELEASED
    });

    it('adoption exemption: a job whose attempt holds a live lease is NOT adopted (registry successor)', async () => {
      const app = makeApp();
      const { job, ref } = await acceptWithAttempt();
      // 超期 job(deadline 已过)但租约仍活:收养必须让路。
      await claimDispatch(db, {
        attemptId: ref.attemptId,
        generation: 0,
        leaseToken: 'live-worker',
        leaseMs: 600_000,
      });
      await db
        .update(schema.job)
        .set({ deadlineAt: new Date(Date.now() - 300_000) })
        .where(eq(schema.job.id, job.id));

      let body = await (await post(app, '/reconcile', {})).json();
      expect(body.adoption.processed).toBe(1);
      expect(body.adoption.repaired).toBe(0);
      expect((await readJob(job.id)).state).toBe('ACCEPTED');

      // 租约过期:同一轮先释放租约,收养线随后能接手(下一轮 EXPIRED)。
      await db
        .update(schema.jobAttempt)
        .set({ dispatchLeaseUntil: new Date(Date.now() - 1_000) })
        .where(eq(schema.jobAttempt.id, ref.attemptId));
      body = await (await post(app, '/reconcile', {})).json();
      expect(body.adoption.repaired).toBe(1);
      const jobRow = await readJob(job.id);
      expect(jobRow.state).toBe('EXPIRED');
      expect(jobRow.errorCode).toBe('EXPIRED_BEFORE_START');
    });
  });

  /*
   * 按秒计价时长闸(LQW-143 / LQW-144,duration-guard.ts):成片长度跟输入媒体走的
   * 按秒计价工具,派发前量一次输入媒体真实秒数。拒 = 现成 pre-dispatch 出口(冻结
   * 全额释放、零供应商调用);LQW-144 起量不出也拒,只有探针之外的内部故障
   * (guard_error)放行并打 error。媒体走假 fetch,供应商走假 fal 适配器。
   */
  describe('pre-dispatch duration guard (LQW-143)', () => {
    const MEDIA = 'https://media.example.com';
    const S1 = `${MEDIA}/suite/presets/lipsync-samples/s1.webp`;

    // ---- 字节夹具(最小可解析形状) ----
    const be32 = (n: number) => [
      (n >>> 24) & 0xff,
      (n >>> 16) & 0xff,
      (n >>> 8) & 0xff,
      n & 0xff,
    ];
    const ascii = (s: string) => Array.from(s, (c) => c.charCodeAt(0));
    const box = (type: string, ...bodies: number[][]) => {
      const body = bodies.flat();
      return [...be32(8 + body.length), ...ascii(type), ...body];
    };
    /** MPEG1 Layer III 128kbps 44.1kHz,每帧 1152 样本。 */
    const mp3OfSeconds = (seconds: number) => {
      const frames = Math.round((seconds * 44100) / 1152);
      const frame = new Array(417).fill(0);
      frame.splice(0, 4, 0xff, 0xfb, 0x90, 0x00);
      return Uint8Array.from(Array.from({ length: frames }, () => frame).flat());
    };
    /** 一条轨的 MP4;mvhd 故意写 1 秒(闸不信它)。 */
    const mp4OfSeconds = (seconds: number) => {
      const ms = Math.round(seconds * 1000);
      const stbl = box(
        'stbl',
        box('stts', [0, 0, 0, 0], be32(1), be32(1), be32(ms)),
        box('stsz', [0, 0, 0, 0], be32(0), be32(1))
      );
      const mdhd = box(
        'mdhd',
        [0, 0, 0, 0],
        be32(0),
        be32(0),
        be32(1000),
        be32(ms),
        [0, 0, 0, 0]
      );
      const trak = box('trak', box('mdia', mdhd, box('minf', stbl)));
      const mvhd = box(
        'mvhd',
        [0, 0, 0, 0],
        be32(0),
        be32(0),
        be32(1000),
        be32(1000),
        new Array(80).fill(0)
      );
      return Uint8Array.from([
        ...box('ftyp', ascii('isom'), be32(512), ascii('isom')),
        ...box('moov', mvhd, trak),
        ...box('mdat', new Array(32).fill(0)),
      ]);
    };
    /** 16KB 伪随机字节(QA 的 BAD 夹具:文件名 bad.webm,内容什么都不是)。 */
    const BAD = (() => {
      const out = new Uint8Array(16 * 1024);
      let x = 0x2468ace;
      for (let i = 0; i < out.length; i += 1) {
        x ^= x << 13;
        x ^= x >>> 17;
        x ^= x << 5;
        out[i] = x & 0xff;
      }
      return out;
    })();
    /**
     * Chrome MediaRecorder('audio/webm;codecs=opus') 形状:未知长度的 Segment /
     * Cluster,没有 Duration,也没有 Cues;每 20ms 一个 Opus 块。
     */
    const webmOfSeconds = (seconds: number) => {
      const unknownSize = [0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff];
      const el = (id: number[], ...bodies: number[][]) => {
        const body = bodies.flat();
        return [...id, 0x01, 0, 0, 0, ...be32(body.length), ...body];
      };
      const opusHead = [...ascii('OpusHead'), 1, 1, 0x38, 0x01, 0x80, 0xbb, 0, 0, 0, 0, 0];
      const tracks = el(
        [0x16, 0x54, 0xae, 0x6b],
        el([0xae], el([0xd7], [1]), el([0x83], [2]), el([0x86], ascii('A_OPUS')), el([0x63, 0xa2], opusHead))
      );
      const parts: number[][] = [
        el([0x1a, 0x45, 0xdf, 0xa3], el([0x42, 0x82], ascii('webm'))),
        [0x18, 0x53, 0x80, 0x67, ...unknownSize],
        el([0x15, 0x49, 0xa9, 0x66], el([0x2a, 0xd7, 0xb1], be32(1_000_000))),
        tracks,
      ];
      const blocks = Math.round(seconds * 50);
      for (let i = 0; i < blocks; i += 1) {
        const ms = i * 20;
        if (ms % 5000 === 0) {
          parts.push([0x1f, 0x43, 0xb6, 0x75, ...unknownSize], el([0xe7], be32(ms)));
        }
        const relative = ms % 5000;
        parts.push(el([0xa3], [0x81, relative >> 8, relative & 0xff, 0x80, 31 << 3, 0, 0]));
      }
      return Uint8Array.from(parts.flat());
    };
    /** Chrome MediaRecorder('video/mp4') 形状的分片 MP4:moov 带 mvex,每秒一个 moof。 */
    const fragmentedMp4OfSeconds = (seconds: number) => {
      const tkhd = box('tkhd', [0, 0, 0, 0], be32(0), be32(0), be32(1), new Array(68).fill(0));
      const mdhd = box('mdhd', [0, 0, 0, 0], be32(0), be32(0), be32(30), be32(0), [0, 0, 0, 0]);
      const stbl = box('stbl', box('stts', [0, 0, 0, 0], be32(0)));
      const mvhd = box('mvhd', [0, 0, 0, 0], be32(0), be32(0), be32(1000), be32(1000), new Array(80).fill(0));
      const trex = box('trex', [0, 0, 0, 0], be32(1), be32(1), be32(1), be32(0), be32(0));
      const parts: number[][] = [
        box('ftyp', ascii('iso5'), be32(512), ascii('iso5')),
        box('moov', mvhd, box('trak', tkhd, box('mdia', mdhd, box('minf', stbl))), box('mvex', trex)),
      ];
      for (let i = 0; i < seconds; i += 1) {
        const tfhd = box('tfhd', [0, 0x02, 0, 0], be32(1));
        const trun = box('trun', [0, 0, 0, 0], be32(30));
        parts.push(box('moof', box('traf', tfhd, trun)), box('mdat', new Array(64).fill(0)));
      }
      return Uint8Array.from(parts.flat());
    };

    function mediaFetch(files: Record<string, Uint8Array>) {
      const calls: string[] = [];
      const impl = (async (
        input: string | URL | Request,
        init?: RequestInit
      ) => {
        const url = String(input);
        calls.push(url);
        const bytes = files[url];
        if (!bytes) return new Response('missing', { status: 404 });
        const range = new Headers(init?.headers).get('range');
        const match = range ? /bytes=(\d+)-(\d+)/.exec(range) : null;
        if (!match) return new Response(bytes.slice(), { status: 200 });
        const start = Number(match[1]);
        const end = Math.min(Number(match[2]), bytes.length - 1);
        return new Response(bytes.slice(start, end + 1), {
          status: 206,
          headers: { 'content-range': `bytes ${start}-${end}/${bytes.length}` },
        });
      }) as typeof fetch;
      return { impl, calls };
    }

    let providerCreates = 0;
    const fakeKling: VideoProviderAdapter = {
      slug: 'kling',
      webhookCapable: false,
      async create() {
        providerCreates += 1;
        return {
          providerTaskId: `fal-task-${providerCreates}`,
          status: 'pending',
          unsignedUrls: [],
          costUsd: null,
          errorMessage: null,
        };
      },
      async get(providerTaskId) {
        return {
          providerTaskId,
          status: 'in_progress',
          unsignedUrls: [],
          costUsd: null,
          errorMessage: null,
        };
      },
      async downloadContent() {
        throw new Error('fake fal: no content');
      },
    };

    let fetchCalls: string[] = [];
    function guardApp(files: Record<string, Uint8Array> = {}) {
      const fake = mediaFetch(files);
      fetchCalls = fake.calls;
      return makeApp({
        asyncAdapters: { ...VIDEO_ADAPTERS, kling: fakeKling },
        apiKeyFor: () => 'test-key',
        mediaBaseUrl: MEDIA,
        mediaFetch: fake.impl,
      });
    }

    beforeEach(async () => {
      providerCreates = 0;
      fetchCalls = [];
      await seedGrant(db, userId, 500_000);
    });

    async function acceptPerSecond(opts: {
      capability: string;
      canonicalModelId: string;
      input: Record<string, unknown>;
    }) {
      await seedApprovedTestRoute(db, opts.canonicalModelId, 'kling');
      const result = await acceptJob(db, {
        ownerId: userId,
        createdByUserId: userId,
        idempotencyKey: testId('idem'),
        capability: opts.capability,
        canonicalModelId: opts.canonicalModelId,
        input: opts.input,
      });
      if (result.outcome !== 'accepted') {
        throw new Error(`accept failed: ${result.outcome}`);
      }
      const [attempt] = await db
        .select({ id: schema.jobAttempt.id })
        .from(schema.jobAttempt)
        .where(eq(schema.jobAttempt.jobId, result.job.id));
      return {
        job: result.job,
        ref: { jobId: result.job.id, attemptId: attempt.id, generation: 0 },
      };
    }

    const lipsync = (audioUrl: string, duration?: number) =>
      acceptPerSecond({
        capability: 'video.lipsync',
        canonicalModelId: 'kling-avatar',
        input: {
          tool: 'lip-sync',
          prompt: '',
          imageUrl: S1,
          imageUrls: [S1],
          audioUrl,
          ...(duration === undefined ? {} : { duration }),
          toolParams: { videoMode: 'standard' },
        },
      });

    async function expectReleasedWithoutProvider(
      job: { id: string; reservationId: string | null; creditsCharged: number },
      attemptId: string,
      code: string
    ) {
      const jobRow = await readJob(job.id);
      expect(jobRow.state).toBe('FAILED');
      expect(jobRow.errorCode).toBe(code);
      const [reservation] = await db
        .select()
        .from(schema.creditReservation)
        .where(eq(schema.creditReservation.id, job.reservationId!));
      expect(reservation.state).toBe('RELEASED');
      expect(reservation.credits).toBe(job.creditsCharged);
      const captures = await db
        .select()
        .from(schema.creditReservationEntry)
        .where(eq(schema.creditReservationEntry.entryType, 'capture'));
      expect(captures).toHaveLength(0);
      const attempt = await readAttempt(attemptId);
      expect(attempt.state).toBe('FAILED');
      expect(attempt.errorCode).toBe(code);
      expect(attempt.providerTaskId).toBeNull(); // 零供应商调用
      expect(attempt.dispatchState).toBe('DISPATCHED');
      expect(providerCreates).toBe(0);
      return attempt;
    }

    const priceOf = async (priceVersion: string) => {
      const [price] = await db
        .select()
        .from(schema.modelPrice)
        .where(eq(schema.modelPrice.id, priceVersion));
      return price;
    };

    // video.upscale / video.dub 按输入秒计费(LQW-212):少报秒数挂长片同样要被闸住。
    describe.each([
      { capability: 'video.upscale', model: 'guard-test-upscale', extra: {} },
      {
        capability: 'video.dub',
        model: 'heygen-translate',
        extra: { toolParams: { targetLanguage: 'ja', lipSync: true } },
      },
    ])('$capability 按输入秒计费', ({ capability, model, extra }) => {
      beforeEach(async () => {
        if (capability !== 'video.upscale') return;
        await db.insert(schema.canonicalModel).values({
          id: model,
          family: 'test',
          displayName: 'Guard Test Upscale',
          mediaType: 'video',
          capabilities: '{"upscale":true}',
          status: 'live',
        });
        await db.insert(schema.modelProviderRoute).values({
          id: `fal-test:${model}`,
          canonicalModelId: model,
          providerSlug: 'kling',
          providerModelId: 'fal-ai/test/upscale',
          priority: 55,
          enabled: true,
          constraints: '["upscale"]',
        });
        await db.insert(schema.modelPrice).values({
          id: testId('pv-guard'),
          canonicalModelId: model,
          credits: 18,
          unit: 'second',
          effectiveAt: new Date(Date.now() - 60_000),
        });
      });

      const submit = (videoUrl: string, duration: number) =>
        acceptPerSecond({
          capability,
          canonicalModelId: model,
          input: { prompt: '', videoUrl, duration, ...extra },
        });

      it('声明 3 秒、实测 20 秒 → 拒派,冻结全额释放,零供应商调用', async () => {
        const video = `${MEDIA}/uploads/long-${capability}.mp4`;
        const app = guardApp({ [video]: mp4OfSeconds(20) });
        const { job, ref } = await submit(video, 3);
        const res = await post(app, '/tasks/dispatch-attempt', ref);
        expect((await res.json()).outcome).toBe(
          'FAILED(INPUT_DURATION_EXCEEDS_BILLED)'
        );
        await expectReleasedWithoutProvider(
          job,
          ref.attemptId,
          'INPUT_DURATION_EXCEEDS_BILLED'
        );
      });

      it('声明秒数与实测一致(容差 1 秒内)→ 放行', async () => {
        const video = `${MEDIA}/uploads/ok-${capability}.mp4`;
        const app = guardApp({ [video]: mp4OfSeconds(12.4) });
        const { job, ref } = await submit(video, 12);
        const res = await post(app, '/tasks/dispatch-attempt', ref);
        expect((await res.json()).outcome).not.toMatch(/^FAILED/);
        expect(providerCreates).toBe(1);
        expect((await readJob(job.id)).errorCode).toBeNull();
      });
    });

    it('少报音频秒数(duration 1 挂 30 秒 MP3)→ 拒派,冻结全额释放,零供应商调用', async () => {
      const audio = `${MEDIA}/library/mirror/probe/long.mp3`;
      const app = guardApp({ [audio]: mp3OfSeconds(30) });
      const { job, ref } = await lipsync(audio, 1);

      // 计费秒数 × 受理钉的单价 = creditsCharged(闸与受理同一只 billableSeconds)。
      const price = await priceOf(job.priceVersion);
      expect(price.unit).toBe('second');
      expect(
        billableSeconds(JSON.parse(job.input as string), 'video.lipsync')
      ).toBe(1);
      expect(job.creditsCharged).toBe(price.credits * 1);

      const res = await post(app, '/tasks/dispatch-attempt', ref);
      expect(res.status).toBe(200);
      expect((await res.json()).outcome).toBe(
        'FAILED(INPUT_DURATION_EXCEEDS_BILLED)'
      );
      const attempt = await expectReleasedWithoutProvider(
        job,
        ref.attemptId,
        'INPUT_DURATION_EXCEEDS_BILLED'
      );
      // providerMessage 的来源:英文写清实测与计费秒数,并让用户回页面重提。
      expect(attempt.errorMessage).toMatch(/is (29\.9\d|30\.0\d)s long/);
      expect(attempt.errorMessage).toContain('billed for 1s');
      expect(attempt.errorMessage).toContain('please resubmit from the page');
      expect(fetchCalls.length).toBeGreaterThan(0);
      expect(fetchCalls.every((u) => u === audio)).toBe(true);
    });

    it('容差一秒内放行:5.34 秒音频按 5 秒计费照常派发', async () => {
      const audio = `${MEDIA}/library/mirror/probe/o.mp3`;
      const app = guardApp({ [audio]: mp3OfSeconds(5.34) });
      const { job, ref } = await lipsync(audio, 5);
      const res = await post(app, '/tasks/dispatch-attempt', ref);
      expect(res.status).toBe(200);
      expect((await res.json()).outcome).not.toMatch(/^FAILED/);
      expect(providerCreates).toBe(1);
      expect((await readJob(job.id)).errorCode).toBeNull();
      expect(fetchCalls.length).toBeGreaterThan(0);
    });

    it('外站 / 非 https 源媒体:零抓取即拒(INPUT_MEDIA_UNVERIFIABLE)', async () => {
      for (const audio of [
        'https://example.com/pm-probe.mp3',
        'http://media.example.com/a.mp3',
      ]) {
        const app = guardApp();
        const { job, ref } = await lipsync(audio, 1);
        const res = await post(app, '/tasks/dispatch-attempt', ref);
        expect((await res.json()).outcome).toBe(
          'FAILED(INPUT_MEDIA_UNVERIFIABLE)'
        );
        const attempt = await expectReleasedWithoutProvider(
          job,
          ref.attemptId,
          'INPUT_MEDIA_UNVERIFIABLE'
        );
        expect(attempt.errorMessage).toContain('please resubmit from the page');
        expect(fetchCalls).toEqual([]);
      }
    });

    it('计费秒数等于能力上限(没带 duration 按 300 收):不抓取,照常派发', async () => {
      const audio = `${MEDIA}/library/mirror/probe/long.mp3`;
      const app = guardApp({ [audio]: mp3OfSeconds(30) });
      const { job, ref } = await lipsync(audio);
      const price = await priceOf(job.priceVersion);
      expect(job.creditsCharged).toBe(price.credits * 300);
      const res = await post(app, '/tasks/dispatch-attempt', ref);
      expect((await res.json()).outcome).not.toMatch(/^FAILED/);
      expect(fetchCalls).toEqual([]);
      expect(providerCreates).toBe(1);
    });

    it('webm 少报(Chrome 录音形状,30 秒报 1 秒)→ 拒派 INPUT_DURATION_EXCEEDS_BILLED', async () => {
      const audio = `${MEDIA}/uploads/voiceover.webm`;
      const app = guardApp({ [audio]: webmOfSeconds(30) });
      const { job, ref } = await lipsync(audio, 1);
      const res = await post(app, '/tasks/dispatch-attempt', ref);
      expect((await res.json()).outcome).toBe('FAILED(INPUT_DURATION_EXCEEDS_BILLED)');
      const attempt = await expectReleasedWithoutProvider(
        job,
        ref.attemptId,
        'INPUT_DURATION_EXCEEDS_BILLED'
      );
      expect(attempt.errorMessage).toMatch(/Input audio is (29\.9\d|30\.0\d)s long/);
      expect(attempt.errorMessage).toContain('billed for 1s');
    });

    it('webm 报对秒数(6 秒报 6 秒)→ 放行', async () => {
      const audio = `${MEDIA}/uploads/voiceover-6s.webm`;
      const app = guardApp({ [audio]: webmOfSeconds(6) });
      const { ref } = await lipsync(audio, 6);
      const res = await post(app, '/tasks/dispatch-attempt', ref);
      expect((await res.json()).outcome).not.toMatch(/^FAILED/);
      expect(providerCreates).toBe(1);
    });

    it('量不出(BAD 字节,文件名 bad.webm)→ 拒派 INPUT_MEDIA_UNVERIFIABLE,冻结全额释放', async () => {
      const audio = `${MEDIA}/uploads/bad.webm`;
      const app = guardApp({ [audio]: BAD });
      const { job, ref } = await lipsync(audio, 1);
      const spy = vi.spyOn(console, 'log');
      try {
        const res = await post(app, '/tasks/dispatch-attempt', ref);
        expect((await res.json()).outcome).toBe('FAILED(INPUT_MEDIA_UNVERIFIABLE)');
        const attempt = await expectReleasedWithoutProvider(
          job,
          ref.attemptId,
          'INPUT_MEDIA_UNVERIFIABLE'
        );
        expect(attempt.errorMessage).toContain('could not be verified');
        expect(attempt.errorMessage).toContain('MP4 / MOV / MP3 / WAV');
        expect(attempt.errorMessage).toContain('resubmit from the page');
        const rejected = spy.mock.calls
          .map(([line]) => {
            try {
              return JSON.parse(String(line)) as Record<string, unknown>;
            } catch {
              return null;
            }
          })
          .filter((entry) => String(entry?.msg).includes('duration guard rejected'));
        expect(rejected).toHaveLength(1);
        expect(rejected[0]).toMatchObject({
          jobId: job.id,
          errorCode: 'INPUT_MEDIA_UNVERIFIABLE',
          extension: 'webm',
          reason: 'unsupported_format',
        });
      } finally {
        spy.mockRestore();
      }
    });

    it('抓不到(媒体域 404)→ 拒派 INPUT_MEDIA_UNVERIFIABLE', async () => {
      const app = guardApp();
      const { job, ref } = await lipsync(`${MEDIA}/uploads/missing.mp3`, 1);
      const res = await post(app, '/tasks/dispatch-attempt', ref);
      expect((await res.json()).outcome).toBe('FAILED(INPUT_MEDIA_UNVERIFIABLE)');
      await expectReleasedWithoutProvider(job, ref.attemptId, 'INPUT_MEDIA_UNVERIFIABLE');
    });

    it('input 里没有源媒体(no_source_media)→ 拒派 INPUT_MEDIA_UNVERIFIABLE', async () => {
      const app = guardApp();
      const { job, ref } = await acceptPerSecond({
        capability: 'video.lipsync',
        canonicalModelId: 'kling-avatar',
        input: {
          tool: 'lip-sync',
          prompt: '',
          imageUrl: S1,
          imageUrls: [S1],
          duration: 1,
          toolParams: { videoMode: 'standard' },
        },
      });
      const res = await post(app, '/tasks/dispatch-attempt', ref);
      expect((await res.json()).outcome).toBe('FAILED(INPUT_MEDIA_UNVERIFIABLE)');
      await expectReleasedWithoutProvider(job, ref.attemptId, 'INPUT_MEDIA_UNVERIFIABLE');
      expect(fetchCalls).toEqual([]);
    });

    it('guard_error(探针之外的内部故障,如读价 unit 失败)→ 放行,打 error 日志', async () => {
      const audio = `${MEDIA}/uploads/long.mp3`;
      const fake = mediaFetch({ [audio]: mp3OfSeconds(30) });
      // 只让时长闸读价 unit 的那条查询失败,其余照常走真库。
      const failingDb = new Proxy(db, {
        get(target, prop, receiver) {
          if (prop === 'select') {
            return (fields?: Record<string, unknown>) => {
              if (fields && Object.keys(fields).length === 1 && 'unit' in fields) {
                throw new Error('price unit read failed');
              }
              return target.select(fields as never);
            };
          }
          return Reflect.get(target, prop, receiver);
        },
      });
      const app = makeApp({
        db: failingDb,
        asyncAdapters: { ...VIDEO_ADAPTERS, kling: fakeKling },
        apiKeyFor: () => 'test-key',
        mediaBaseUrl: MEDIA,
        mediaFetch: fake.impl,
      });
      const { job, ref } = await lipsync(audio, 1);
      const spy = vi.spyOn(console, 'error');
      try {
        const res = await post(app, '/tasks/dispatch-attempt', ref);
        expect((await res.json()).outcome).not.toMatch(/^FAILED/);
        expect(providerCreates).toBe(1);
        expect(fake.calls).toEqual([]);
        const errors = spy.mock.calls
          .map(([line]) => {
            try {
              return JSON.parse(String(line)) as Record<string, unknown>;
            } catch {
              return null;
            }
          })
          .filter(
            (entry) =>
              entry?.level === 'error' &&
              String(entry.msg).includes('duration guard failed internally')
          );
        expect(errors).toHaveLength(1);
        expect(errors[0]).toMatchObject({
          jobId: job.id,
          canonical: 'kling-avatar',
          capability: 'video.lipsync',
        });
        expect(String(errors[0]?.reason)).toMatch(/^guard_error: .*price unit read failed/);
      } finally {
        spy.mockRestore();
      }
    });

    it('motion 视频路径:12 秒视频报 1 秒 → 拒;4.875 秒视频报 5 秒 → 放行', async () => {
      const long = `${MEDIA}/uploads/long.mp4`;
      const short = `${MEDIA}/suite/presets/replace-character/v1/tutorial.mp4`;
      const files = { [long]: mp4OfSeconds(12), [short]: mp4OfSeconds(4.875) };
      const motion = (videoUrl: string, duration: number) =>
        acceptPerSecond({
          capability: 'video.motion',
          canonicalModelId: 'kling-v3-motion',
          input: {
            tool: 'motion-sync',
            prompt: '',
            imageUrl: S1,
            videoUrl,
            duration,
          },
        });

      const rejected = await motion(long, 1);
      const res = await post(guardApp(files), '/tasks/dispatch-attempt', rejected.ref);
      expect((await res.json()).outcome).toBe(
        'FAILED(INPUT_DURATION_EXCEEDS_BILLED)'
      );
      const attempt = await expectReleasedWithoutProvider(
        rejected.job,
        rejected.ref.attemptId,
        'INPUT_DURATION_EXCEEDS_BILLED'
      );
      expect(attempt.errorMessage).toContain('Input video is 12.00s long');

      const passed = await motion(short, 5);
      const res2 = await post(guardApp(files), '/tasks/dispatch-attempt', passed.ref);
      expect((await res2.json()).outcome).not.toMatch(/^FAILED/);
      expect(providerCreates).toBe(1);
    });

    it('分片 MP4(Chrome 录像形状)少报:12 秒报 1 秒 → 拒;报 12 秒 → 放行', async () => {
      const video = `${MEDIA}/uploads/recording.mp4`;
      const files = { [video]: fragmentedMp4OfSeconds(12) };
      const motion = (duration: number) =>
        acceptPerSecond({
          capability: 'video.motion',
          canonicalModelId: 'kling-v3-motion',
          input: { tool: 'motion-sync', prompt: '', imageUrl: S1, videoUrl: video, duration },
        });
      const rejected = await motion(1);
      const res = await post(guardApp(files), '/tasks/dispatch-attempt', rejected.ref);
      expect((await res.json()).outcome).toBe('FAILED(INPUT_DURATION_EXCEEDS_BILLED)');
      const attempt = await expectReleasedWithoutProvider(
        rejected.job,
        rejected.ref.attemptId,
        'INPUT_DURATION_EXCEEDS_BILLED'
      );
      expect(attempt.errorMessage).toContain('Input video is 12.00s long');

      const passed = await motion(12);
      const res2 = await post(guardApp(files), '/tasks/dispatch-attempt', passed.ref);
      expect((await res2.json()).outcome).not.toMatch(/^FAILED/);
      expect(providerCreates).toBe(1);
    });

    it('有 videoUrl 就核视频(白牌 lip-sync:3 秒视频 + 长音频,报 3 秒放行)', async () => {
      const video = `${MEDIA}/uploads/face.mp4`;
      const audio = `${MEDIA}/uploads/long.mp3`;
      const app = guardApp({
        [video]: mp4OfSeconds(3),
        [audio]: mp3OfSeconds(60),
      });
      const { ref } = await acceptPerSecond({
        capability: 'video.lipsync',
        canonicalModelId: 'sync-lipsync-v3',
        input: {
          tool: 'lip-sync',
          prompt: '',
          videoUrl: video,
          audioUrl: audio,
          duration: 3,
        },
      });
      const res = await post(app, '/tasks/dispatch-attempt', ref);
      expect((await res.json()).outcome).not.toMatch(/^FAILED/);
      expect(fetchCalls.length).toBeGreaterThan(0);
      expect(fetchCalls.every((u) => u === video)).toBe(true);
      expect(providerCreates).toBe(1);
    });

    it('ltx-2.3-retake 不核(duration 是选段秒数):不抓取,照常派发', async () => {
      const video = `${MEDIA}/uploads/long.mp4`;
      const app = guardApp({ [video]: mp4OfSeconds(20) });
      const { ref } = await acceptPerSecond({
        capability: 'video.edit',
        canonicalModelId: 'ltx-2.3-retake',
        input: {
          tool: 'edit-video',
          prompt: 'make it rain',
          videoUrl: video,
          duration: 2,
        },
      });
      const res = await post(app, '/tasks/dispatch-attempt', ref);
      expect((await res.json()).outcome).not.toMatch(/^FAILED/);
      expect(fetchCalls).toEqual([]);
      expect(providerCreates).toBe(1);
    });

    it('受理钉的价 unit 不是 second(按次计价)不核', async () => {
      await db.insert(schema.modelPrice).values({
        id: testId('pv-job'),
        canonicalModelId: 'kling-avatar',
        credits: 500,
        unit: 'job',
        effectiveAt: new Date(Date.now() - 1_000),
      });
      const audio = `${MEDIA}/uploads/long.mp3`;
      const app = guardApp({ [audio]: mp3OfSeconds(30) });
      const { job, ref } = await lipsync(audio, 1);
      expect((await priceOf(job.priceVersion)).unit).toBe('job');
      const res = await post(app, '/tasks/dispatch-attempt', ref);
      expect((await res.json()).outcome).not.toMatch(/^FAILED/);
      expect(fetchCalls).toEqual([]);
      expect(providerCreates).toBe(1);
    });
  });
});
