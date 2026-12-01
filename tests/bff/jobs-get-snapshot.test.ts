/**
 * LQW-231:GET /api/jobs/<id> 的读面投影 —— 上游 /rpc/jobs.get 的 JSON 原样
 * (HTTP 之后 enqueuedAt 是 ISO 字符串)过 JobBundle.parse,再经 toJobSnapshot
 * 投影;reservation 三态(HELD / CAPTURED / RELEASED)与 credits 原样透出。
 *
 * 线上对照(2026-09-30):c7e74e6e 这单上游回 200、769 字节、25~74 ms ——
 * 读面的包很小,JobBundle.parse 不是 503 的来源(503 是 Worker 1102
 * exceededMemory,见 docs/validation-runs/LQW-231.dev-profile.json)。
 */
import { describe, expect, it } from 'vitest';

import { JobSnapshot, toJobSnapshot } from '@/shared/contracts/job-progress';
import { JobBundle } from '@/shared/contracts/jobs';

/** 与 readJobBundle 产出同形的 HTTP JSON(字段取自 z-image 成功单的形状)。 */
function upstreamJson(overrides: {
  state?: string;
  errorCode?: string | null;
  reservation?: { id: string; state: string; credits: number } | null;
  assets?: { r2Key: string; contentType: string; bytes: number | null }[];
}) {
  return JSON.parse(
    JSON.stringify({
      job: {
        id: 'c7e74e6e-dc01-439f-8b16-7845432b4c19',
        ownerType: 'user',
        ownerId: 'user-1',
        state: overrides.state ?? 'SUCCEEDED',
        errorCode: overrides.errorCode ?? null,
        providerMessage: null,
        attemptCount: 1,
        currentInstanceId: null,
      },
      reservation:
        overrides.reservation === undefined
          ? { id: 'res-1', state: 'CAPTURED', credits: 18 }
          : overrides.reservation,
      dispatch: {
        state: 'DISPATCHED',
        generation: 1,
        attempts: 1,
        taskName: 'projects/x/locations/y/queues/z/tasks/t',
        enqueuedAt: new Date('2026-09-30T10:11:16Z'),
        lastError: null,
      },
      assets: overrides.assets ?? [
        {
          r2Key: 'gen/c7e74e6e/a1/o0.png',
          contentType: 'image/png',
          bytes: 123456,
        },
      ],
    })
  ) as unknown;
}

describe('jobs.get → JobSnapshot 投影(LQW-231)', () => {
  it('成功单:reservation CAPTURED + 实扣 credits 原样透出', () => {
    const snap = toJobSnapshot(JobBundle.parse(upstreamJson({})), 1_000);
    expect(JobSnapshot.parse(snap)).toEqual({
      jobId: 'c7e74e6e-dc01-439f-8b16-7845432b4c19',
      state: 'SUCCEEDED',
      errorCode: null,
      providerMessage: null,
      assetRefs: ['gen/c7e74e6e/a1/o0.png'],
      reservation: { id: 'res-1', state: 'CAPTURED', credits: 18 },
      updatedAt: 1_000,
    });
  });

  it('失败退款单:reservation RELEASED,assetRefs 为空', () => {
    const snap = toJobSnapshot(
      JobBundle.parse(
        upstreamJson({
          state: 'FAILED',
          errorCode: 'PROVIDER_FAILED',
          reservation: { id: 'res-2', state: 'RELEASED', credits: 214 },
          assets: [],
        })
      ),
      2_000
    );
    expect(snap.reservation).toEqual({
      id: 'res-2',
      state: 'RELEASED',
      credits: 214,
    });
    expect(snap.assetRefs).toEqual([]);
    expect(snap.errorCode).toBe('PROVIDER_FAILED');
  });

  it('进行中单:reservation HELD', () => {
    const snap = toJobSnapshot(
      JobBundle.parse(
        upstreamJson({
          state: 'RUNNING',
          reservation: { id: 'res-3', state: 'HELD', credits: 18 },
          assets: [],
        })
      ),
      3_000
    );
    expect(snap.reservation?.state).toBe('HELD');
  });

  it('无 reservation 的旧单:reservation null 不抛', () => {
    const snap = toJobSnapshot(
      JobBundle.parse(upstreamJson({ reservation: null })),
      4_000
    );
    expect(snap.reservation).toBeNull();
  });

  it('上游 JSON 本身很小(与线上 769 字节同量级)', () => {
    const bytes = JSON.stringify(upstreamJson({})).length;
    expect(bytes).toBeLessThan(2_048);
  });
});
