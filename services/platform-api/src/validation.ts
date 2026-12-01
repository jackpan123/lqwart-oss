/**
 * S11 re-validation operator surface(ADR 0002 §5)—— G 轨 harness 操作面,
 * 移植自 workers/platform/src/validation-routes.ts。Mounted under
 * /dev/validation/* BEHIND the PLATFORM_RPC_SECRET gate(app.ts)—— this is
 * scaffolding for the suite, never a user surface. Verdicts come from the
 * report queries in @/platform/kernel/validation(DB-only,ADR 0001
 * doctrine); these routes only flip flags and inject faults.
 *
 * 端点级差异(ADR 0003 §2.2「CF-R2/CF-R4b 类别 retire」,报告登记):
 * - cfr2/alarm(DO alarm)、cfr2/queue(Queues delaySeconds)、cfr2/sleep
 *   (Workflows step.sleep)、queue-poison(队列毒丸)、create-burst
 *   (Workflows create 限速)依赖已退役的 CF 机制 → 410 Gone。
 *   deadline 语义在 PG 侧成为 worker-loop timers,包络并入 PG-R7 重测。
 * - W1-E 追加退役:outbox-flood / republish(relay 机制 harness)随
 *   kernel_outbox 一并 410;report 的 scenario=outbox 换 scenario=dispatch
 *   (byDispatchState / generation 分布 / 过期租约 / 恰一次三元组,
 *   E-34..E-39);Push-R 的重放/重驱 harness 随 W1-G PR 重建。
 * 其余(flags / grant / bulk-accept / cfn2 / expire-jobs / report)语义原样;
 * bulk-accept 在受理后走与 /rpc/jobs.accept 同一条内联入队路径。
 */
import { Hono } from 'hono';
import { and, eq, gte, inArray, lte } from 'drizzle-orm';

import * as schema from '@/config/db/schema.postgres';
import { acceptJob, type KernelDb } from '@/platform/kernel/accept';
import { dispatchTaskId } from '@/platform/kernel/ids';
import { KERNEL_FLAGS, setFlag, type KernelFlag } from '@/platform/kernel/flags';
import { transitionJob } from '@/platform/kernel/state';
import {
  dispatchCensus,
  jobsCensus,
  probeReport,
} from '@/platform/kernel/validation';
import { getUuid } from '@/shared/lib/hash';

import { enqueueAttempt } from '../../shared/dispatch';
import type { ApiDeps } from './app';

const GONE = {
  error: 'gone',
  reason:
    'CF mechanism retired (ADR 0003 §2.2): DO alarms / Queues delaySeconds / Workflows probes have no Cloud Run counterpart; deadline envelope re-measured inside PG-R7',
} as const;

const GONE_OUTBOX = {
  error: 'gone',
  reason:
    'kernel_outbox retired (ADR 0005 §3.2, W1-E): the dispatch ledger lives on job_attempt; replay/redrive harnesses re-land with the W1-G push harness PR',
} as const;

export function createValidationRouter(deps: ApiDeps): Hono {
  const app = new Hono();

  const requireDb = (): KernelDb | null => deps.db;

  // ---- kill switches ------------------------------------------------------
  app.post('/flag', async (c) => {
    const db = requireDb();
    if (!db) return c.json({ error: 'db_not_configured' }, 503);
    const body = (await c.req.json().catch(() => ({}))) as {
      name?: string;
      value?: string;
    };
    if (
      !KERNEL_FLAGS.includes(body.name as KernelFlag) ||
      (body.value !== 'on' && body.value !== 'off')
    ) {
      return c.json({ error: 'name must be a kernel flag, value on|off' }, 400);
    }
    await setFlag(db, body.name as KernelFlag, body.value);
    // kernel.dispatch_create_fail 即 Push-R1 的 CreateTask 失败注入开关
    // (TaskBus failCreate 钩子在两个服务的 index.ts 接线,E-42)。
    return c.json({ ok: true, name: body.name, value: body.value });
  });

  // ---- smoke-user grant top-up (CF-R5/CF-R7 need >1000 credits) -----------
  app.post('/grant', async (c) => {
    const db = requireDb();
    if (!db) return c.json({ error: 'db_not_configured' }, 503);
    const body = (await c.req.json().catch(() => ({}))) as {
      credits?: number;
    };
    const credits = Number(body.credits ?? 0);
    if (!Number.isInteger(credits) || credits <= 0 || credits > 100_000) {
      return c.json({ error: 'credits must be 1..100000' }, 400);
    }
    const id = `validation-grant-${getUuid().slice(0, 8)}`;
    await db.insert(schema.credit).values({
      id,
      userId: 'smoke-user',
      ownerType: 'user',
      ownerId: 'smoke-user',
      transactionNo: id,
      transactionType: 'grant',
      status: 'active',
      credits,
      remainingCredits: credits,
    });
    return c.json({ ok: true, grantId: id, credits });
  });

  // ---- PG-R5 setup: server-side bulk accept -------------------------------
  // The drill needs its jobs injected FAST relative to instance lifetimes;
  // a client-side loader on a flaky network can smear injection over
  // minutes and miss the termination window (happened twice live, CF-R5).
  // Setup is not the scenario — the accepts still go through the real
  // acceptJob.
  app.post('/bulk-accept', async (c) => {
    const db = requireDb();
    if (!db) return c.json({ error: 'db_not_configured' }, 503);
    const body = (await c.req.json().catch(() => ({}))) as {
      count?: number;
      model?: string;
      prompt?: string;
      deadlineMs?: number;
      tagPrefix?: string;
    };
    const n = Math.min(Math.max(Number(body.count ?? 0), 1), 200);
    const tagPrefix = body.tagPrefix ?? `bulk-${getUuid().slice(0, 8)}`;
    if (!body.model || !body.prompt) {
      return c.json({ error: 'model and prompt required' }, 400);
    }
    const startedAt = Date.now();
    let accepted = 0;
    let duplicates = 0;
    let enqueued = 0;
    const failures: string[] = [];
    for (let i = 0; i < n; i++) {
      const result = await acceptJob(db, {
        ownerId: 'smoke-user',
        createdByUserId: 'smoke-user',
        idempotencyKey: `${tagPrefix}-${i}`,
        capability: 'video.t2v',
        canonicalModelId: body.model,
        deadlineMs: body.deadlineMs,
        input: { prompt: body.prompt },
      });
      if (result.outcome === 'accepted') {
        accepted++;
        // 与 /rpc/jobs.accept 同一入队语义(E-04):失败被吞,attempt 停
        // PENDING —— Push-R1 的注入窗内这里就是「受理零 5xx」的证据面。
        if (deps.taskBus && deps.executorBaseUrl) {
          const enq = await enqueueAttempt(
            {
              db,
              taskBus: deps.taskBus,
              executorBaseUrl: deps.executorBaseUrl,
              failEnqueuedWriteback: deps.failEnqueuedWriteback,
            },
            {
              jobId: result.job.id,
              attemptId: result.attempt.id,
              generation: result.attempt.dispatchGeneration,
            }
          );
          if (enq.enqueued) enqueued++;
        }
      } else if (result.outcome === 'duplicate') duplicates++;
      else failures.push(result.outcome);
    }
    return c.json({
      ok: failures.length === 0,
      accepted,
      duplicates,
      enqueued,
      failures: failures.slice(0, 5),
      elapsedMs: Date.now() - startedAt,
      tagPrefix,
    });
  });

  // ---- CF-R2 delayed-accuracy probes + CF-R4b poison:机制退役 → 410 ------
  app.post('/cfr2/alarm', (c) => c.json(GONE, 410));
  app.post('/cfr2/queue', (c) => c.json(GONE, 410));
  app.post('/cfr2/sleep', (c) => c.json(GONE, 410));
  app.post('/queue-poison', (c) => c.json(GONE, 410));
  // CF-R7 helper: Workflows create() 限速探针 —— 引擎退役 → 410。
  app.post('/create-burst', (c) => c.json(GONE, 410));

  // ---- PG-N2: batch-atomicity poison transactions -------------------------
  app.post('/cfn2', async (c) => {
    const db = requireDb();
    if (!db) return c.json({ error: 'db_not_configured' }, 503);
    return c.json(await runCfn2(db));
  });

  // ---- CF-R1/CF-R6 的 outbox flood + republish:机制随 kernel_outbox
  // 退役 → 410(W1-E)。Push-R2 的 task 重放器/重驱 harness 是不同机制,
  // 随 W1-G harness PR 交付。
  app.post('/outbox-flood', (c) => c.json(GONE_OUTBOX, 410));
  app.post('/republish', (c) => c.json(GONE_OUTBOX, 410));

  // ---- PG-R5 helper: bulk-cancel stranded validation jobs -----------------
  app.post('/expire-jobs', async (c) => {
    const db = requireDb();
    if (!db) return c.json({ error: 'db_not_configured' }, 503);
    const body = (await c.req.json().catch(() => ({}))) as {
      jobIds?: string[];
    };
    const ids = (body.jobIds ?? []).slice(0, 50);
    let changed = 0;
    for (const id of ids) {
      if (await transitionJob(db, id, 'ACCEPTED', 'CANCELED')) changed++;
    }
    return c.json({ ok: true, changed });
  });

  // ---- verdict reports ----------------------------------------------------
  app.get('/report', async (c) => {
    const db = requireDb();
    if (!db) return c.json({ error: 'db_not_configured' }, 503);
    const scenario = c.req.query('scenario');
    if (scenario === 'probes') {
      const mechanism = c.req.query('mechanism') ?? 'alarm';
      const sinceMs = Number(c.req.query('sinceMs') ?? 0);
      return c.json(await probeReport(db, mechanism, sinceMs));
    }
    if (scenario === 'jobs') {
      const fromMs = Number(c.req.query('fromMs') ?? 0);
      const toMs = Number(c.req.query('toMs') ?? Date.now());
      return c.json(await jobsCensus(db, fromMs, toMs));
    }
    if (scenario === 'dispatch') {
      // 派发视图(E-34..E-38):byDispatchState / generation 与 attempts
      // 分布 / 过期租约残留 / 恰一次三元组对账;fromMs/toMs 即注入窗。
      const fromMs = Number(c.req.query('fromMs') ?? 0);
      const toMs = Number(c.req.query('toMs') ?? Date.now());
      return c.json(await dispatchCensus(db, fromMs, toMs));
    }
    if (scenario === 'attempt-refs') {
      // W1-G harness 取数面:窗口内 attempt 的派发引用三元组
      // (jobId/attemptId/generation)+ 重放与混沌注入要的关联列。
      // 只是 harness 喂料,不是判定 —— 判定仍走 scenario=dispatch census。
      const fromMs = Number(c.req.query('fromMs') ?? 0);
      const toMs = Number(c.req.query('toMs') ?? Date.now());
      const states = c.req.query('states')?.split(',');
      const conditions = [
        gte(schema.jobAttempt.createdAt, new Date(fromMs)),
        lte(schema.jobAttempt.createdAt, new Date(toMs)),
      ];
      if (states?.length) {
        conditions.push(inArray(schema.jobAttempt.dispatchState, states));
      }
      const rows = await db
        .select({
          jobId: schema.jobAttempt.jobId,
          attemptId: schema.jobAttempt.id,
          generation: schema.jobAttempt.dispatchGeneration,
          taskName: schema.jobAttempt.taskName,
          dispatchState: schema.jobAttempt.dispatchState,
          providerSlug: schema.jobAttempt.providerSlug,
          providerTaskId: schema.jobAttempt.providerTaskId,
        })
        .from(schema.jobAttempt)
        .where(and(...conditions))
        .limit(2000);
      return c.json({ count: rows.length, rows });
    }
    if (scenario === 'job-states') {
      // Tiny helper for drills: ids by state for jobs created in a window.
      // PG dialect:createdAt 是 timestamptz,绑定 Date 而非裸 epoch-ms。
      const fromMs = Number(c.req.query('fromMs') ?? 0);
      const states = (c.req.query('states') ?? 'RUNNING').split(',');
      const rows = await db
        .select({ id: schema.job.id, state: schema.job.state })
        .from(schema.job)
        .where(
          and(
            gte(schema.job.createdAt, new Date(fromMs)),
            inArray(schema.job.state, states)
          )
        )
        .limit(2000);
      return c.json({ count: rows.length, rows });
    }
    return c.json({ error: 'unknown scenario' }, 400);
  });

  app.all('*', (c) => c.json({ error: 'unknown validation route' }, 404));

  return app;
}

/**
 * PG-N2(CF-N2 的 heir):two poison acceptance TRANSACTIONS against the
 * REAL database. Variant A aborts mid-unit via the money trigger
 * (reservation over funds); variant B aborts on the LAST statement via
 * UNIQUE(reservation_id, entry_type) — the strongest ordering: earlier
 * statements must roll back too. Zero residue across five tables is the
 * pass line. 语句链镜像 W1-E 的真实受理事务(job/step/attempt(PENDING)/
 * reservation/entry —— outbox 行随退役换成 attempt 行,acceptJob 同序),
 * 否则毒丸测的就是一个不存在的单元。
 */
async function runCfn2(db: KernelDb) {
  const mkJobUnit =
    (jobId: string, reservationCredits: number, duplicateEntry: boolean) =>
    async (tx: KernelDb) => {
      const stepId = getUuid();
      const attemptId = getUuid();
      const reservationId = getUuid();
      const deadlineAt = new Date(Date.now() + 600_000);
      await tx.insert(schema.job).values({
        id: jobId,
        ownerType: 'user',
        ownerId: 'smoke-user',
        createdByUserId: 'smoke-user',
        idempotencyKey: `cfn2-${jobId}`,
        requestHash: 'cfn2',
        capability: 'image.t2i',
        mediaType: 'image',
        canonicalModelId: 'stub-pixel',
        providerRoute: 'stub:pixel',
        priceVersion: 'pv0-stub-pixel',
        creditsCharged: 1,
        reservationId,
        input: '{"prompt":"cfn2"}',
        state: 'ACCEPTED',
        deadlineAt,
      });
      await tx.insert(schema.jobStep).values({
        id: stepId,
        jobId,
        stepNo: 1,
        stage: 'main',
        state: 'ACCEPTED',
        reservationId,
      });
      await tx.insert(schema.jobAttempt).values({
        id: attemptId,
        jobId,
        stepId,
        attemptNo: 1,
        providerSlug: 'stub',
        providerRoute: 'pixel',
        state: 'DISPATCHING',
        dispatchState: 'PENDING',
        dispatchGeneration: 0,
        taskName: dispatchTaskId(attemptId, 0),
        nextDispatchAt: new Date(Date.now() + 60_000),
      });
      await tx.insert(schema.creditReservation).values({
        id: reservationId,
        ownerType: 'user',
        ownerId: 'smoke-user',
        jobId,
        stepId,
        credits: reservationCredits,
        state: 'HELD',
        expiresAt: new Date(deadlineAt.getTime() + 3_600_000),
      });
      await tx.insert(schema.creditReservationEntry).values({
        id: getUuid(),
        reservationId,
        entryType: 'reserve',
        credits: reservationCredits,
      });
      if (duplicateEntry) {
        await tx.insert(schema.creditReservationEntry).values({
          id: getUuid(),
          reservationId,
          entryType: 'reserve', // UNIQUE(reservation_id, entry_type) violation
          credits: reservationCredits,
        });
      }
    };

  const run = async (unit: (tx: KernelDb) => Promise<void>) => {
    try {
      await db.transaction(async (tx) => {
        await unit(tx);
      });
      return { aborted: false as const, error: null };
    } catch (error) {
      return { aborted: true as const, error: String(error).slice(0, 200) };
    }
  };

  const jobA = `cfn2a-${getUuid().slice(0, 8)}`;
  const jobB = `cfn2b-${getUuid().slice(0, 8)}`;
  // A: trigger RAISE mid-unit (statement 3 of 5).
  const resultA = await run(mkJobUnit(jobA, 10_000_000, false));
  // B: UNIQUE violation on the LAST statement (6 of 6).
  const resultB = await run(mkJobUnit(jobB, 1, true));

  const residue = async (jobId: string) => {
    const jobs = await db
      .select({ id: schema.job.id })
      .from(schema.job)
      .where(eq(schema.job.id, jobId));
    const steps = await db
      .select({ id: schema.jobStep.id })
      .from(schema.jobStep)
      .where(eq(schema.jobStep.jobId, jobId));
    const reservations = await db
      .select({ id: schema.creditReservation.id })
      .from(schema.creditReservation)
      .where(eq(schema.creditReservation.jobId, jobId));
    const reservationIds = reservations.map((row) => row.id);
    const entries =
      reservationIds.length > 0
        ? await db
            .select({ id: schema.creditReservationEntry.id })
            .from(schema.creditReservationEntry)
            .where(
              inArray(
                schema.creditReservationEntry.reservationId,
                reservationIds
              )
            )
        : [];
    const attempts = await db
      .select({ id: schema.jobAttempt.id })
      .from(schema.jobAttempt)
      .where(eq(schema.jobAttempt.jobId, jobId));
    return {
      job: jobs.length,
      jobStep: steps.length,
      reservation: reservations.length,
      entries: entries.length,
      attempts: attempts.length,
    };
  };

  const residueA = await residue(jobA);
  const residueB = await residue(jobB);
  const zero = (r: Record<string, number>) =>
    Object.values(r).every((n) => n === 0);
  return {
    pass:
      resultA.aborted && resultB.aborted && zero(residueA) && zero(residueB),
    variantA: { ...resultA, residue: residueA },
    variantB: { ...resultB, residue: residueB },
  };
}
