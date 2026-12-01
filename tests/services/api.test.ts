import { seedApprovedTestRoute } from '../kernel/supply-fixture';
/**
 * platform-api 单测(W1-D 移植,W1-E 对齐派发账本):webhook ingress
 * (dedup / 坏签名零写入 / 隔离行)+ rpc & /dev 鉴权(PLATFORM_RPC_SECRET
 * fail-closed)+ 受理内联入队(fake TaskBus;Push-R1 缝隙:CreateTask
 * 失败不碰 202,E-04)+ 410 探针契约 + kernel-smoke 主线。
 */
import { getFlag, setFlag } from '@/platform/kernel/flags';
import { dispatchTaskId } from '@/platform/kernel/ids';
import { signOpenRouterPayload } from '@/platform/kernel/webhook';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import * as schema from '@/config/db/schema.postgres';
import { JobProgressEvent } from '@/shared/contracts/job-progress';

import { createApp } from '../../services/platform-api/src/app';
import { progressStreamKey } from '../../services/shared/progress';
import {
  createKernelTestDb,
  seedUser,
  type KernelTestDb,
} from '../kernel/helpers';
import {
  acceptStubJob,
  fakeCache,
  fakeTaskBus,
  seedGrant,
  type FakeCacheHarness,
  type FakeTaskBusHarness,
} from './helpers';

const WEBHOOK_SECRET = 'whsec_test';
const RPC_SECRET = 'pfs-test-secret';
// dispatch task 的推送目标(fake bus 只存不投,url 仍应指向 executor)。
const EXECUTOR_URL = 'https://platform-executor.test';

describe('platform-api (W1-D port of webhook ingress + smoke surface)', () => {
  let db: KernelTestDb;
  let bus: FakeTaskBusHarness;
  let cache: FakeCacheHarness;

  beforeEach(async () => {
    ({ db } = await createKernelTestDb());
    await seedApprovedTestRoute(db, 'seedance-2.0');
    bus = fakeTaskBus();
    cache = fakeCache();
  });

  function makeApp(env: Record<string, string | undefined> = {}) {
    return createApp({
      db,
      // W1-E:受理提交后内联入队走注入的 fake TaskBus(不碰 Cloud Tasks);
      // harness 存在 `bus` 上,用例直接断言 tasks Map / 注入 failCreate。
      taskBus: bus.bus,
      // W2 轨B1:进度通道走 fake CachePort;用例断言 entries / 拨 failOps。
      cache: cache.cache,
      executorBaseUrl: EXECUTOR_URL,
      renderBaseUrl: 'https://platform-render.test',
      // 与 index.ts 同款接线(Push-R2 子注入,W1-G):flag 读同一 PGlite。
      failEnqueuedWriteback: async () =>
        (await getFlag(
          db,
          'kernel.dispatch_enqueued_writeback_fail',
          'off'
        )) === 'on',
      env: {
        PLATFORM_RPC_SECRET: RPC_SECRET,
        OPENROUTER_WEBHOOK_SECRET: WEBHOOK_SECRET,
        ...env,
      },
    });
  }

  it('deduplicates review delivery within a resume epoch and recovers old transport tombstones', async () => {
    const app = makeApp();
    const stepId = 'ps_12345678-abcd';
    const send = (dispatchEpoch: unknown) =>
      app.request('/rpc/production-review.dispatch', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-platform-secret': RPC_SECRET,
        },
        body: JSON.stringify({ stepId, phase: 'primary', dispatchEpoch }),
      });
    expect((await send(0)).status).toBe(200);
    expect((await send(0)).status).toBe(200);
    expect(bus.tasks.size).toBe(1);
    expect((await send(1)).status).toBe(200);
    expect(bus.tasks.size).toBe(2);
    expect([...bus.tasks.keys()]).toEqual([
      `production-review-v2-${stepId}-primary-e0`,
      `production-review-v2-${stepId}-primary-e1`,
    ]);
    expect([...bus.tasks.values()].map((t) => t.payload)).toEqual([
      { stepId, phase: 'primary' },
      { stepId, phase: 'primary' },
    ]);
    expect((await send(-1)).status).toBe(400);
    expect((await send('1')).status).toBe(400);
    expect(bus.tasks.size).toBe(2);
  });

  /** /rpc/jobs.accept 快捷方式(带鉴权头;载荷由用例自备)。 */
  const postAccept = (app: ReturnType<typeof makeApp>, body: unknown) =>
    app.request('/rpc/jobs.accept', {
      method: 'POST',
      body: JSON.stringify(body),
      headers: {
        'content-type': 'application/json',
        'x-platform-secret': RPC_SECRET,
      },
    });

  async function signedHook(
    app: ReturnType<typeof makeApp>,
    body: string,
    opts: { secret?: string; idempotencyKey?: string } = {}
  ) {
    const header = await signOpenRouterPayload(
      body,
      opts.secret ?? WEBHOOK_SECRET,
      Math.floor(Date.now() / 1000)
    );
    return app.request('/hooks/openrouter', {
      method: 'POST',
      body,
      headers: {
        'content-type': 'application/json',
        'X-OpenRouter-Signature': header,
        ...(opts.idempotencyKey
          ? { 'X-OpenRouter-Idempotency-Key': opts.idempotencyKey }
          : {}),
      },
    });
  }

  const eventBody = (taskId: string) =>
    JSON.stringify({
      type: 'video.generation.completed',
      data: { id: taskId, status: 'completed' },
    });

  // /healthz 被 *.run.app 公网前端保留拦截(W1-B 实证),公网探活走 /livez。
  //
  // 探针带发布标识:三条部署面各自独立上线,「这个 revision 是哪一版代码、
  // 期望哪一批迁移」只能由进程自己讲。**不带库标记**(那是 /health/deep 的事,
  // 在鉴权门后):这两条是公网可达的。
  it.each(['/healthz', '/livez'])('%s responds 200', async (path) => {
    vi.stubEnv('RELEASE_SHA', 'abc123');
    vi.stubEnv('MIGRATION_JOURNAL_HASH', 'journal-sha256');
    try {
      const res = await makeApp().request(path);
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({
        ok: true,
        service: 'platform-api',
        releaseSha: 'abc123',
        migrationJournalHash: 'journal-sha256',
      });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('webhook dedup: same providerEventId delivered twice lands exactly one inbox row', async () => {
    const app = makeApp();
    const body = eventBody('or-task-dedup');

    const first = await signedHook(app, body, {
      idempotencyKey: 'j1-completed',
    });
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ ok: true, deduped: false });

    const second = await signedHook(app, body, {
      idempotencyKey: 'j1-completed',
    });
    expect(second.status).toBe(200);
    expect(await second.json()).toMatchObject({ ok: true, deduped: true });

    const rows = await db.select().from(schema.webhookInbox);
    expect(rows).toHaveLength(1);
    expect(rows[0].providerEventId).toBe('j1-completed');
    expect(rows[0].jobId).toBeNull(); // unknown job -> quarantine row, never 500
    expect(rows[0].processedAt).toBeNull(); // 消费方(executor)才写 processedAt
  });

  it('webhook with a known provider task attaches jobId (executor short-poll finds it)', async () => {
    const userId = await seedUser(db);
    await seedGrant(db, userId);
    const job = await acceptStubJob(db, userId, { mediaType: 'video' });
    // W1-E:受理事务已内建 attempt 行(uq_job_attempt_step_no 挡二次插入),
    // 按 executor 提交供应商后的真实形态把供应商坐标写回该行。
    await db
      .update(schema.jobAttempt)
      .set({
        providerSlug: 'openrouter',
        providerRoute: 'or/model',
        providerTaskId: 'or-task-known',
        state: 'RUNNING',
      })
      .where(eq(schema.jobAttempt.jobId, job.id));

    const app = makeApp();
    const response = await signedHook(app, eventBody('or-task-known'));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, known: true });
    const rows = await db.select().from(schema.webhookInbox);
    expect(rows).toHaveLength(1);
    expect(rows[0].jobId).toBe(job.id);
  });

  it('bad signature: 401 and ZERO rows written (nothing an attacker could amplify)', async () => {
    const app = makeApp();
    const response = await signedHook(app, eventBody('or-task-evil'), {
      secret: 'whsec_wrong',
    });
    expect(response.status).toBe(401);
    expect(await db.select().from(schema.webhookInbox)).toHaveLength(0);
  });

  it('webhook secret unset: ingress 503s before reading anything', async () => {
    const app = makeApp({ OPENROUTER_WEBHOOK_SECRET: undefined });
    const response = await app.request('/hooks/openrouter', {
      method: 'POST',
      body: eventBody('x'),
    });
    expect(response.status).toBe(503);
  });

  it('non-openrouter hooks are 404 (fal is poll-only; no public audit sink — PR #36 review)', async () => {
    const app = makeApp();
    for (const path of ['/hooks/fal', '/hooks/nobody']) {
      const response = await app.request(path, { method: 'POST', body: '{}' });
      expect(response.status).toBe(404);
    }
    expect(await db.select().from(schema.webhookInbox)).toHaveLength(0);
  });

  describe('rpc + /dev auth (PR #34: x-platform-secret, fail-closed)', () => {
    it('no secret header -> 404; wrong secret -> 404; right secret -> real answer', async () => {
      const app = makeApp();
      const bare = await app.request('/rpc/jobs.get?id=nope');
      expect(bare.status).toBe(404);
      expect(await bare.json()).toEqual({ error: 'not found' });

      const wrong = await app.request('/rpc/jobs.get?id=nope', {
        headers: { 'x-platform-secret': 'guess' },
      });
      expect(wrong.status).toBe(404);
      expect(await wrong.json()).toEqual({ error: 'not found' });

      const userId = await seedUser(db);
      await seedGrant(db, userId);
      // 经 rpc 受理(受理 + 成功入队),读面才有 ENQUEUED 的派发账本视图。
      const accepted = await postAccept(app, {
        ownerId: userId,
        idempotencyKey: 'rpc-auth-read-1',
        capability: 'image.t2i',
        canonicalModelId: 'stub-pixel',
        input: { prompt: 'auth read probe' },
      });
      expect(accepted.status).toBe(202);
      const { jobId } = (await accepted.json()) as { jobId: string };

      const right = await app.request(`/rpc/jobs.get?id=${jobId}`, {
        headers: { 'x-platform-secret': RPC_SECRET },
      });
      expect(right.status).toBe(200);
      const bundle = (await right.json()) as {
        job: { id: string; state: string };
        dispatch: {
          state: string;
          generation: number;
          taskName: string | null;
        } | null;
      };
      expect(bundle.job.id).toBe(jobId);
      expect(bundle.job.state).toBe('ACCEPTED');
      // W1-E:outboxPublished 随 kernel_outbox 退役,读面换最新 attempt 的
      // 派发列:受理+成功入队后 ENQUEUED,taskName 即确定性派发 id。
      const [attemptRow] = await db
        .select({ id: schema.jobAttempt.id })
        .from(schema.jobAttempt)
        .where(eq(schema.jobAttempt.jobId, jobId));
      expect(bundle.dispatch).toMatchObject({
        state: 'ENQUEUED',
        generation: 0,
        taskName: dispatchTaskId(attemptRow.id, 0),
      });
    });

    it('PLATFORM_RPC_SECRET unset: rpc and /dev/* are 404 even with a header (fail-closed)', async () => {
      const app = makeApp({ PLATFORM_RPC_SECRET: undefined });
      for (const path of [
        '/rpc/jobs.get?id=x',
        '/dev/kernel-smoke/x',
        '/health/deep',
      ]) {
        const response = await app.request(path, {
          headers: { 'x-platform-secret': 'anything' },
        });
        expect(response.status).toBe(404);
      }
    });

    it('jobs.accept round trip: 202 accepted then 200 duplicate on the same idempotency key', async () => {
      const userId = await seedUser(db);
      await seedGrant(db, userId);
      const app = makeApp();
      const payload = {
        ownerId: userId,
        idempotencyKey: 'rpc-idem-1',
        capability: 'image.t2i',
        canonicalModelId: 'stub-pixel',
        input: { prompt: 'rpc accept' },
      };
      const first = await postAccept(app, payload);
      expect(first.status).toBe(202);
      const firstBody = (await first.json()) as {
        jobId: string;
        enqueued: boolean;
      };
      expect(firstBody.jobId).toBeTruthy();
      expect(firstBody.enqueued).toBe(true); // W1-E:202 附带入队结果

      // 入队证据:fake bus 里出现确定性 dispatch task(<attemptId>-g0),
      // 推送目标是 executor 的 /tasks/dispatch-attempt。
      const [attemptRow] = await db
        .select({ id: schema.jobAttempt.id })
        .from(schema.jobAttempt)
        .where(eq(schema.jobAttempt.jobId, firstBody.jobId));
      const taskId = dispatchTaskId(attemptRow.id, 0);
      expect(bus.tasks.has(taskId)).toBe(true);
      expect(bus.tasks.get(taskId)!.url).toBe(
        `${EXECUTOR_URL}/tasks/dispatch-attempt`
      );

      const dup = await postAccept(app, payload);
      expect(dup.status).toBe(200);
      expect(await dup.json()).toMatchObject({
        jobId: firstBody.jobId,
        duplicate: true,
      });
      // duplicate 臂绝不触发再入队:bus 里仍只有第一次那一个 task。
      expect(bus.tasks.size).toBe(1);

      const missing = await postAccept(app, { ownerId: userId });
      expect(missing.status).toBe(400);
    });

    it('Push-R1 seam: injected CreateTask failure keeps accept at 202, attempt stays PENDING (E-04)', async () => {
      const userId = await seedUser(db);
      await seedGrant(db, userId);
      bus.failCreate = true; // fake harness 版的 kernel.dispatch_create_fail
      const app = makeApp();
      const res = await postAccept(app, {
        ownerId: userId,
        idempotencyKey: 'rpc-pushr1-1',
        capability: 'image.t2i',
        canonicalModelId: 'stub-pixel',
        input: { prompt: 'push-r1 seam' },
      });
      // 受理与派发解耦:入队失败不升级为 5xx,响应只如实报 enqueued:false。
      expect(res.status).toBe(202);
      const body = (await res.json()) as { jobId: string; enqueued: boolean };
      expect(body.enqueued).toBe(false);
      expect(bus.tasks.size).toBe(0);

      // attempt 停留 PENDING 等补偿扫描接手,失败摘要记入派发账本。
      const [attempt] = await db
        .select()
        .from(schema.jobAttempt)
        .where(eq(schema.jobAttempt.jobId, body.jobId));
      expect(attempt.dispatchState).toBe('PENDING');
      expect(attempt.lastDispatchError).toContain(
        'injected CreateTask failure'
      );
    });

    it('W2 轨B1:受理 202 与重复 200 各推一帧 state 快照到进度通道', async () => {
      const userId = await seedUser(db);
      await seedGrant(db, userId);
      const app = makeApp();
      const payload = {
        ownerId: userId,
        idempotencyKey: 'rpc-progress-1',
        capability: 'image.t2i',
        canonicalModelId: 'stub-pixel',
        input: { prompt: 'progress publish' },
      };
      const first = await postAccept(app, payload);
      expect(first.status).toBe(202);
      const { jobId } = (await first.json()) as { jobId: string };

      const dup = await postAccept(app, payload);
      expect(dup.status).toBe(200);

      const events = cache
        .entries(progressStreamKey(jobId))
        .map((entry) => JobProgressEvent.parse(JSON.parse(entry.fields.json)));
      expect(events.map((e) => e.seq)).toEqual([1, 2]);
      expect(events.every((e) => e.kind === 'state')).toBe(true);
      expect(events[0].state).toBe('ACCEPTED');
    });

    it('W2 轨B1 / Push-R6 缝隙:cache 全故障不改变受理语义(202,零 5xx)', async () => {
      const userId = await seedUser(db);
      await seedGrant(db, userId);
      cache.failOps = true; // fake harness 版的 kernel.cache_ops_fail
      const app = makeApp();
      const res = await postAccept(app, {
        ownerId: userId,
        idempotencyKey: 'rpc-pushr6-1',
        capability: 'image.t2i',
        canonicalModelId: 'stub-pixel',
        input: { prompt: 'push-r6 seam' },
      });
      // Redis 故障不阻断主链路:受理照常 202 且入队照常发生。
      expect(res.status).toBe(202);
      const body = (await res.json()) as { jobId: string; enqueued: boolean };
      expect(body.enqueued).toBe(true);
      expect(cache.entries(progressStreamKey(body.jobId))).toEqual([]);
    });

    it('影子计价 flag 开着时,受理仍是 202,日志里多出一行脱敏过的观测', async () => {
      const userId = await seedUser(db);
      await seedGrant(db, userId);
      const app = makeApp();
      /** 老链路归一化后的 create-video 载荷:带 prompt、带签名 URL,没有 mode。 */
      const videoBody = (idempotencyKey: string) => ({
        ownerId: userId,
        idempotencyKey,
        capability: 'video.t2v',
        canonicalModelId: 'seedance-2.0',
        tool: 'create-video',
        input: {
          tool: 'create-video',
          prompt: 'ocean sunrise',
          visualReferences: ['https://r2.example/x.png?X-Amz-Signature=abc'],
          duration: 5,
          resolution: '720p',
          aspectRatio: '16:9',
          generateAudio: true,
          generate_audio: true,
        },
      });

      // log.* 把结构化 JSON 写到 console.log,spy 到行级即可断言。
      const lines: string[] = [];
      const spy = vi
        .spyOn(console, 'log')
        .mockImplementation((...args: unknown[]) => {
          lines.push(args.map(String).join(' '));
        });
      try {
        const off = await postAccept(app, videoBody('rpc-shadow-off'));
        expect(off.status).toBe(202);
        // flag 没开 = 一行都不该有(默认关来自调用点显式的 'off' 兜底)。
        expect(
          lines.filter((line) => line.includes('pricing shadow v2'))
        ).toEqual([]);

        await setFlag(db, 'kernel.pricing_shadow_v2', 'on');
        const on = await postAccept(app, videoBody('rpc-shadow-on'));
        expect(on.status).toBe(202);

        const shadowLines = lines.filter((line) =>
          line.includes('pricing shadow v2')
        );
        expect(shadowLines).toHaveLength(1);
        expect(shadowLines[0]).toContain('"status":"quoted"');
        // 兄弟日志行都带 service;去重键让重放不会被算进聚合。
        expect(shadowLines[0]).toContain('"service":"platform-api"');
        expect(shadowLines[0]).toContain('"idempotencyKey":"rpc-shadow-on"');
        // 日志是留存期最长、可见面最宽的那一面:prompt 与签名 URL 绝不能进。
        expect(shadowLines[0]).not.toContain('ocean sunrise');
        expect(shadowLines[0]).not.toContain('X-Amz-Signature');
      } finally {
        spy.mockRestore();
      }
    });
  });

  describe('/dev surface', () => {
    const authed = { 'x-platform-secret': RPC_SECRET };

    it('kernel-smoke accepts with the smoke seed and reads back the bundle', async () => {
      const app = makeApp();
      const response = await app.request('/dev/kernel-smoke', {
        method: 'POST',
        body: JSON.stringify({ model: 'stub-pixel', prompt: 'smoke pixel' }),
        headers: { 'content-type': 'application/json', ...authed },
      });
      expect(response.status).toBe(202);
      const body = (await response.json()) as {
        jobId: string;
        state: string;
        enqueued: boolean;
      };
      expect(body.state).toBe('ACCEPTED');
      expect(body.enqueued).toBe(true); // W1-E:202 附带入队结果

      const read = await app.request(`/dev/kernel-smoke/${body.jobId}`, {
        headers: authed,
      });
      expect(read.status).toBe(200);
      const bundle = (await read.json()) as {
        job: { state: string };
        reservation: { state: string };
      };
      expect(bundle.job.state).toBe('ACCEPTED');
      expect(bundle.reservation.state).toBe('HELD');
    });

    it('retired CF probe endpoints answer 410 gone; live validation routes still work', async () => {
      const app = makeApp();
      // W1-E 追加退役:outbox-flood / republish 随 kernel_outbox 一并 410。
      for (const path of [
        '/dev/validation/cfr2/alarm',
        '/dev/validation/cfr2/queue',
        '/dev/validation/cfr2/sleep',
        '/dev/validation/queue-poison',
        '/dev/validation/create-burst',
        '/dev/validation/outbox-flood',
        '/dev/validation/republish',
      ]) {
        const response = await app.request(path, {
          method: 'POST',
          body: '{}',
          headers: { 'content-type': 'application/json', ...authed },
        });
        expect(response.status).toBe(410);
      }

      // kernel.relay_enabled 随 relay 退役;白名单现役成员是 Push-R1 注入器。
      const flag = await app.request('/dev/validation/flag', {
        method: 'POST',
        body: JSON.stringify({
          name: 'kernel.dispatch_create_fail',
          value: 'off',
        }),
        headers: { 'content-type': 'application/json', ...authed },
      });
      expect(flag.status).toBe(200);
      const [row] = await db
        .select()
        .from(schema.config)
        .where(eq(schema.config.name, 'kernel.dispatch_create_fail'));
      expect(row.value).toBe('off');

      // scenario=outbox 随表退役,继任 scenario=dispatch(E-34..E-38):
      // 受理 1 单、成功入队、未执行 → ENQUEUED 计 1,恰一次三元组零违规。
      const userId = await seedUser(db);
      await seedGrant(db, userId);
      const accepted = await postAccept(app, {
        ownerId: userId,
        idempotencyKey: 'report-dispatch-1',
        capability: 'image.t2i',
        canonicalModelId: 'stub-pixel',
        input: { prompt: 'dispatch census' },
      });
      expect(accepted.status).toBe(202);

      const report = await app.request(
        `/dev/validation/report?scenario=dispatch&fromMs=0&toMs=${Date.now() + 60_000}`,
        { headers: authed }
      );
      expect(report.status).toBe(200);
      const census = (await report.json()) as {
        totalAttempts: number;
        byDispatchState: Record<string, number>;
        generationDistribution: Record<string, number>;
        exactlyOnce: { succeededJobs: number; violations: unknown[] };
      };
      expect(census.totalAttempts).toBe(1);
      expect(census.byDispatchState).toEqual({ ENQUEUED: 1 });
      expect(census.generationDistribution).toEqual({ '0': 1 });
      expect(census.exactlyOnce.violations).toEqual([]);
    });

    it('scenario=attempt-refs hands harness scripts the dispatch references (W1-G)', async () => {
      const app = makeApp();
      const userId = await seedUser(db);
      await seedGrant(db, userId);
      const accepted = await postAccept(app, {
        ownerId: userId,
        idempotencyKey: 'attempt-refs-1',
        capability: 'image.t2i',
        canonicalModelId: 'stub-pixel',
        input: { prompt: 'attempt refs' },
      });
      expect(accepted.status).toBe(202);
      const { jobId } = (await accepted.json()) as { jobId: string };

      const res = await app.request(
        `/dev/validation/report?scenario=attempt-refs&fromMs=0&toMs=${Date.now() + 60_000}`,
        { headers: authed }
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        count: number;
        rows: Array<{
          jobId: string;
          attemptId: string;
          generation: number;
          taskName: string;
          dispatchState: string;
          providerSlug: string;
          providerTaskId: string | null;
        }>;
      };
      expect(body.count).toBe(1);
      const [row] = body.rows;
      expect(row.jobId).toBe(jobId);
      expect(row.generation).toBe(0);
      expect(row.dispatchState).toBe('ENQUEUED');
      expect(row.taskName).toBe(`${row.attemptId}-g0`);
      expect(row.providerSlug).toBe('stub');

      // states 过滤:窗口内无 PENDING → 空集。
      const filtered = await app.request(
        `/dev/validation/report?scenario=attempt-refs&fromMs=0&toMs=${Date.now() + 60_000}&states=PENDING`,
        { headers: authed }
      );
      expect(((await filtered.json()) as { count: number }).count).toBe(0);
    });

    it('kernel.dispatch_enqueued_writeback_fail strands accepts in PENDING while the task is already queued (Push-R2 sub-injection)', async () => {
      const app = makeApp();
      // bulk-accept 固定 ownerId='smoke-user'(操作面契约),先落座席。
      await seedUser(db, 'smoke-user');
      await seedGrant(db, 'smoke-user');
      await setFlag(db, 'kernel.dispatch_enqueued_writeback_fail', 'on');
      try {
        const bulk = await app.request('/dev/validation/bulk-accept', {
          method: 'POST',
          body: JSON.stringify({
            count: 3,
            model: 'stub-clip',
            prompt: 'writeback loss drill',
          }),
          headers: { 'content-type': 'application/json', ...authed },
        });
        expect(bulk.status).toBe(200);
        const body = (await bulk.json()) as {
          accepted: number;
          enqueued: number;
        };
        // 受理照常,入队回写被丢弃 —— enqueued 计 0,task 却已在总线上。
        expect(body.accepted).toBe(3);
        expect(body.enqueued).toBe(0);
        expect(bus.tasks.size).toBe(3);
        const attempts = await db
          .select({ dispatchState: schema.jobAttempt.dispatchState })
          .from(schema.jobAttempt);
        expect(attempts.every((row) => row.dispatchState === 'PENDING')).toBe(
          true
        );
      } finally {
        await setFlag(db, 'kernel.dispatch_enqueued_writeback_fail', 'off');
      }
    });

    it('health/deep answers db + dispatch backlog behind the gate', async () => {
      const app = makeApp();
      // 受理 1 单且成功入队:ENQUEUED 不算 PENDING 积压(W1-E 口径),
      // dispatchBacklogAgeMs 保持 null(无积压)。
      const userId = await seedUser(db);
      await seedGrant(db, userId);
      const accepted = await postAccept(app, {
        ownerId: userId,
        idempotencyKey: 'health-deep-1',
        capability: 'image.t2i',
        canonicalModelId: 'stub-pixel',
        input: { prompt: 'health deep' },
      });
      expect(accepted.status).toBe(202);

      const response = await app.request('/health/deep', { headers: authed });
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        service: 'platform-api',
        dbOk: true,
        dispatchBacklogAgeMs: null,
      });
    });

    /*
     * 迁移与代码是两条独立的部署线(cloudbuild.yaml:先 migrate、再 deploy 两
     * 个镜像)。它们错位时**不报错** —— 新代码读一张还没建的列,表现是某条路由
     * 偶发 500。所以 migrate 那一步把「这批迁移的指纹」写进 config,运维面把
     * 「本进程期望的指纹」跟它对上,答一个布尔。
     *
     * 这三条只在**鉴权门后**:库标记讲的是这套系统的部署内情,不对公网。
     */
    describe('/health/deep 的迁移对版', () => {
      const seedMarkers = async (releaseSha: string, journalHash: string) => {
        for (const [name, value] of [
          ['ops.migration_release_sha', releaseSha],
          ['ops.migration_journal_hash', journalHash],
        ]) {
          await db.insert(schema.config).values({ name, value });
        }
      };

      it('库标记与进程期望一致 → migrationInSync:true,两个值都摊出来', async () => {
        vi.stubEnv('RELEASE_SHA', 'abc123');
        vi.stubEnv('MIGRATION_JOURNAL_HASH', 'journal-sha256');
        try {
          await seedMarkers('abc123', 'journal-sha256');
          const app = makeApp();

          const response = await app.request('/health/deep', {
            headers: authed,
          });
          expect(response.status).toBe(200);
          expect(await response.json()).toMatchObject({
            releaseSha: 'abc123',
            expectedMigrationJournalHash: 'journal-sha256',
            appliedMigrationJournalHash: 'journal-sha256',
            appliedReleaseSha: 'abc123',
            migrationInSync: true,
          });
        } finally {
          vi.unstubAllEnvs();
        }
      });

      it('库里那批迁移不是这份代码期望的那批 → migrationInSync:false', async () => {
        vi.stubEnv('RELEASE_SHA', 'abc123');
        vi.stubEnv('MIGRATION_JOURNAL_HASH', 'journal-sha256');
        try {
          await seedMarkers('older-sha', 'journal-of-an-older-batch');
          const app = makeApp();

          expect(
            await (
              await app.request('/health/deep', { headers: authed })
            ).json()
          ).toMatchObject({
            expectedMigrationJournalHash: 'journal-sha256',
            appliedMigrationJournalHash: 'journal-of-an-older-batch',
            appliedReleaseSha: 'older-sha',
            migrationInSync: false,
          });
        } finally {
          vi.unstubAllEnvs();
        }
      });

      it('库里一条标记都没有 → 两个 applied 是 null 且 migrationInSync:false', async () => {
        const app = makeApp();

        expect(
          await (await app.request('/health/deep', { headers: authed })).json()
        ).toMatchObject({
          appliedMigrationJournalHash: null,
          appliedReleaseSha: null,
          migrationInSync: false,
        });
      });

      it('这些库标记不出现在公网探针上', async () => {
        const app = makeApp();

        for (const path of ['/healthz', '/livez']) {
          const payload = (await (await app.request(path)).json()) as Record<
            string,
            unknown
          >;
          expect(Object.keys(payload).sort()).toEqual([
            'migrationJournalHash',
            'ok',
            'releaseSha',
            'revision',
            'service',
          ]);
        }
      });
    });
  });

  describe('/rpc/providers.status (ADR 0006 §2.2 — credential probe, values never leave the process)', () => {
    const authed = { 'x-platform-secret': RPC_SECRET };

    it('behind the platform secret gate, reports env names + booleans only', async () => {
      const app = makeApp({
        // 注入一枚凭据:探针只应回 configured:true,**绝不回值**。
        GEMINI_API_KEY: 'super-secret-value',
      });

      const bare = await app.request('/rpc/providers.status');
      expect(bare.status).toBe(404);

      const response = await app.request('/rpc/providers.status', {
        headers: authed,
      });
      expect(response.status).toBe(200);
      const body = (await response.json()) as {
        providers: {
          slug: string;
          credentials: { env: string; configured: boolean }[];
          adapterRegistered: boolean;
          drift: string[];
        }[];
      };

      const google = body.providers.find((p) => p.slug === 'google');
      expect(google).toBeDefined();
      expect(google!.adapterRegistered).toBe(true);
      expect(google!.credentials).toEqual([
        {
          env: 'GEMINI_API_KEY',
          label: 'API Key',
          required: true,
          configured: true,
          aliases: [],
        },
      ]);
      // fal 未注入 → configured false;stub 无需凭据。
      const fal = body.providers.find((p) => p.slug === 'fal');
      expect(fal!.credentials[0].configured).toBe(false);
      const stub = body.providers.find((p) => p.slug === 'stub');
      expect(stub!.credentials).toEqual([]);
      expect(stub!.adapterRegistered).toBe(true);

      // 全响应体不允许携带密钥值(串化后扫词)。
      const raw = JSON.stringify(body);
      expect(raw).not.toContain('super-secret-value');
    });

    it('reports manifest↔adapter drift as strings per provider', async () => {
      const app = makeApp();
      const response = await app.request('/rpc/providers.status', {
        headers: authed,
      });
      const body = (await response.json()) as {
        providers: { slug: string; drift: string[] }[];
      };
      // 名录一致:全部 drift 为空(registry.ts 同增同减的护栏面)。
      for (const provider of body.providers) {
        expect(provider.drift).toEqual([]);
      }
    });
  });
});
