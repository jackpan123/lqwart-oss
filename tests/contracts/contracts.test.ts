/**
 * W2 契约冻结测试:zod 单一来源与消费面的对齐钉子。
 *
 * ① round-trip:各 schema 收下典型载荷、拒绝坏形态;
 * ② 类型钉:契约 AcceptJobParams 与 kernel acceptJob 实参双向兼容
 *   (interface 收敛为 z.infer 后不再有第二定义源);
 * ③ 词表钉:accept outcome ↔ ErrorCode 映射完备(失败五臂全有词);
 * ④ wire 钉:/rpc/jobs.get 真实返回(PGlite + stub 受理)过 JobBundle.parse
 *   ——readJobBundle 改形状必先改契约。
 */
import { acceptJob, type AcceptJobParams } from '@/platform/kernel/accept';
import {
  ErrorCode,
  ErrorEnvelope,
  itemEnvelope,
} from '@/shared/contracts/http-envelope';
import {
  JobProgressEvent,
  JobSnapshot,
  toJobSnapshot,
} from '@/shared/contracts/job-progress';
import {
  AcceptJobParamsSchema,
  AcceptJobResultSchema,
  JobBundle,
  JobSubmitRequest,
  ModelUnavailableReason,
} from '@/shared/contracts/jobs';
import { CreditSummary } from '@/shared/contracts/credits';
import { beforeEach, describe, expect, expectTypeOf, it } from 'vitest';

import { createApp } from '../../services/platform-api/src/app';
import {
  createKernelTestDb,
  seedUser,
  type KernelTestDb,
} from '../kernel/helpers';
import { acceptStubJob, fakeTaskBus, seedGrant } from '../services/helpers';

const RPC_SECRET = 'pfs-contract-test';

describe('contracts: schema round-trips', () => {
  it('AcceptJobParamsSchema accepts a canonical payload and rejects empties', () => {
    const ok = AcceptJobParamsSchema.safeParse({
      ownerId: 'u1',
      createdByUserId: 'u1',
      idempotencyKey: 'idem-1',
      capability: 'image.t2i',
      canonicalModelId: 'stub-pixel',
      input: { prompt: 'hi' },
    });
    expect(ok.success).toBe(true);
    expect(
      AcceptJobParamsSchema.safeParse({
        ownerId: 'u1',
        createdByUserId: 'u1',
        idempotencyKey: '',
        capability: 'image.t2i',
        canonicalModelId: 'stub-pixel',
        input: {},
      }).success,
    ).toBe(false);
    expect(
      AcceptJobParamsSchema.safeParse({
        ownerId: 'u1',
        createdByUserId: 'u1',
        idempotencyKey: 'idem-1',
        capability: 'image.t2i',
        canonicalModelId: 'stub-pixel',
        input: {},
        deadlineMs: -5,
      }).success,
    ).toBe(false);
  });

  it('JobSubmitRequest requires non-empty selectors', () => {
    expect(
      JobSubmitRequest.safeParse({
        capability: 'image.t2i',
        canonicalModelId: 'stub-pixel',
        input: { prompt: 'x' },
      }).success,
    ).toBe(true);
    expect(
      JobSubmitRequest.safeParse({
        capability: '',
        canonicalModelId: 'stub-pixel',
        input: {},
      }).success,
    ).toBe(false);
  });

  it('JobProgressEvent round-trips and bounds progress to 0..1', () => {
    const ev = {
      jobId: 'j1',
      seq: 3,
      kind: 'progress' as const,
      state: 'RUNNING',
      progress: 0.5,
      ts: 1_754_300_000_000,
    };
    expect(JobProgressEvent.parse(ev)).toEqual(ev);
    expect(
      JobProgressEvent.safeParse({ ...ev, progress: 1.5 }).success,
    ).toBe(false);
    expect(JobProgressEvent.safeParse({ ...ev, kind: 'nope' }).success).toBe(
      false,
    );
  });

  it('envelopes discriminate on success and CreditSummary parses', () => {
    const item = itemEnvelope(JobSnapshot);
    const snap: JobSnapshot = {
      jobId: 'j1',
      state: 'SUCCEEDED',
      errorCode: null,
      providerMessage: null,
      assetRefs: ['gen/j1/a1/o0.png'],
      reservation: { id: 'r1', state: 'CAPTURED', credits: 1 },
      updatedAt: 1_754_300_000_000,
    };
    expect(item.parse({ success: true, data: snap }).data.jobId).toBe('j1');
    expect(
      ErrorEnvelope.parse({
        success: false,
        error: { code: 'insufficient_credits', message: '积分不足' },
      }).error.code,
    ).toBe('insufficient_credits');
    expect(
      CreditSummary.parse({
        balanceCredits: 100,
        heldCredits: 1,
        availableCredits: 99,
      }).availableCredits,
    ).toBe(99);
  });
});

describe('contracts: kernel type pin', () => {
  it('contract AcceptJobParams is assignable to acceptJob params and back', () => {
    // 双向 assignable = interface 收敛后无第二定义源。
    type KernelParams = Parameters<typeof acceptJob>[1];
    expectTypeOf<AcceptJobParams>().toMatchTypeOf<KernelParams>();
    expectTypeOf<KernelParams>().toMatchTypeOf<AcceptJobParams>();
  });

  it('accept outcome vocabulary maps completely into ErrorCode wire words', () => {
    const outcomes = AcceptJobResultSchema.options.map(
      (o) => o.shape.outcome.value,
    );
    expect(outcomes.sort()).toEqual(
      [
        'accepted',
        'accepts_disabled',
        'conflict',
        'duplicate',
        'insufficient_credits',
        'model_unavailable',
      ].sort(),
    );
    // 失败四臂逐词在 ErrorCode 里(accepted/duplicate 走成功信封,不入词表)。
    for (const failure of [
      'conflict',
      'insufficient_credits',
      'accepts_disabled',
      'model_unavailable',
    ]) {
      expect(ErrorCode.safeParse(failure).success).toBe(true);
    }
  });

  it('exposes route ambiguity as a stable model-unavailable wire reason', () => {
    expect(ModelUnavailableReason.parse('AMBIGUOUS_ENABLED_ROUTES')).toBe(
      'AMBIGUOUS_ENABLED_ROUTES',
    );
  });
});

describe('contracts: /rpc/jobs.get wire shape (PGlite)', () => {
  let db: KernelTestDb;

  beforeEach(async () => {
    ({ db } = await createKernelTestDb());
  });

  function makeApp() {
    return createApp({
      db,
      taskBus: fakeTaskBus().bus,
      executorBaseUrl: 'https://platform-executor.test',
      env: { PLATFORM_RPC_SECRET: RPC_SECRET },
    });
  }

  it('readJobBundle output parses as JobBundle and projects to JobSnapshot', async () => {
    const userId = await seedUser(db);
    await seedGrant(db, userId, 177);
    const job = await acceptStubJob(db, userId);

    const app = makeApp();
    const res = await app.request(`/rpc/jobs.get?id=${job.id}`, {
      headers: { 'x-platform-secret': RPC_SECRET },
    });
    expect(res.status).toBe(200);
    const bundle = JobBundle.parse(await res.json());
    expect(bundle.job.id).toBe(job.id);
    expect(bundle.job.ownerId).toBe(userId);
    expect(bundle.reservation?.state).toBe('HELD');
    // stub 路由:0052 面额换算后 1 → 18。
    expect(bundle.reservation?.credits).toBe(18);

    const snap = JobSnapshot.parse(toJobSnapshot(bundle, Date.now()));
    expect(snap.jobId).toBe(job.id);
    expect(snap.reservation?.credits).toBe(18);
    expect(snap.assetRefs).toEqual([]);
  });
});
