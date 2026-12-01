/**
 * 轨A BFF 路由测试(node 环境;route handler 是 (Request)=>Response 纯函数,
 * 直接 import 调用,不起 Next 服务)。
 *
 * 隔离面:getSignUser / platform-client / rate-limit 全部 vi.mock ——
 * 本文件只审「session 门 → 校验 → 限流 → 上游映射表 → 信封」这条 BFF
 * 职责链;上游真实形状由 tests/contracts(PGlite)钉住,不在此重复。
 *
 * ⚠ JobSnapshot 的字段是**契约必填**(src/shared/contracts/job-progress.ts):
 * toJobSnapshot 恒输出 providerMessage(无则 null),而下面的期望对象是 toEqual
 * 逐键比,少一个键就红。以后谁再给 JobSnapshot 加必填字段,记得同步补这里的
 * 期望对象与 tests/hooks/use-generation-job.test.tsx 的 snapshotEnvelope()。
 */
import { GET } from '@/app/api/jobs/[id]/route';
import { POST } from '@/app/api/jobs/route';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ErrorEnvelope, itemEnvelope } from '@/shared/contracts/http-envelope';
import { JobSnapshot } from '@/shared/contracts/job-progress';
import { JobSubmitResult, type JobBundle } from '@/shared/contracts/jobs';
import { getJobBundle, submitJob } from '@/shared/lib/platform-client';
import { enforceMinIntervalRateLimit } from '@/shared/lib/rate-limit';
import { getSignUser } from '@/shared/models/user';

vi.mock('@/shared/models/user', () => ({
  getSignUser: vi.fn(async () => undefined),
  // 团队工作区第二期:提交取当前主体(null = 回落个人),读门按主体放行。
  getActiveOwner: vi.fn(async () => null),
  canUserAccessOwner: vi.fn(
    async (userId: string, owner: { ownerType: string; ownerId: string }) =>
      owner.ownerType === 'user' && owner.ownerId === userId
  ),
}));
vi.mock('@/shared/lib/platform-client', () => ({
  submitJob: vi.fn(),
  getJobBundle: vi.fn(),
}));
vi.mock('@/shared/lib/rate-limit', () => ({
  enforceMinIntervalRateLimit: vi.fn(async () => null),
}));

type SignUser = NonNullable<Awaited<ReturnType<typeof getSignUser>>>;
const USER = { id: 'user-1' } as unknown as SignUser;

const mockGetSignUser = vi.mocked(getSignUser);
const mockSubmitJob = vi.mocked(submitJob);
const mockGetJobBundle = vi.mocked(getJobBundle);
const mockRateLimit = vi.mocked(enforceMinIntervalRateLimit);

// 旧端点白名单(LQW-145):只收 FORM_ROUTES 登记的对,这里取 edit-image 那条。
const VALID_BODY = {
  capability: 'image.i2i',
  canonicalModelId: 'gemini-3-pro-image',
  input: { prompt: 'a tiny lighthouse' },
};

function postRequest(
  opts: {
    body?: unknown;
    rawBody?: string;
    /** null = 不带 Idempotency-Key header。 */
    idempotencyKey?: string | null;
  } = {}
) {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
  };
  if (opts.idempotencyKey !== null) {
    headers['Idempotency-Key'] = opts.idempotencyKey ?? 'idem-1';
  }
  return new Request('http://bff.test/api/jobs', {
    method: 'POST',
    headers,
    body: opts.rawBody ?? JSON.stringify(opts.body ?? VALID_BODY),
  });
}

function getJob(id: string) {
  // Next 16:动态段 handler 第二参 params 是 Promise(payment/notify 同款)。
  return GET(new Request(`http://bff.test/api/jobs/${id}`), {
    params: Promise.resolve({ id }),
  });
}

async function expectErrorEnvelope(
  res: Response,
  httpStatus: number,
  code: string
) {
  expect(res.status).toBe(httpStatus);
  const envelope = ErrorEnvelope.parse(await res.json());
  expect(envelope.error.code).toBe(code);
  return envelope;
}

const BUNDLE: JobBundle = {
  job: {
    id: 'job-1',
    ownerType: 'user' as const,
    ownerId: 'user-1',
    state: 'SUCCEEDED',
    errorCode: null,
    attemptCount: 1,
    currentInstanceId: null,
  },
  reservation: { id: 'res-1', state: 'CAPTURED', credits: 2 },
  dispatch: {
    state: 'ENQUEUED',
    generation: 1,
    attempts: 1,
    taskName: 'projects/p/queues/q/tasks/t1',
    enqueuedAt: '2026-08-04T00:00:00.000Z',
    lastError: null,
  },
  assets: [
    { r2Key: 'gen/job-1/a1/o0.png', contentType: 'image/png', bytes: 1234 },
  ],
};

describe('POST /api/jobs', () => {
  beforeEach(() => {
    mockGetSignUser.mockResolvedValue(USER);
  });

  it('未登录 → 401 unauthenticated,不触上游', async () => {
    mockGetSignUser.mockResolvedValue(undefined);
    const res = await POST(postRequest());
    await expectErrorEnvelope(res, 401, 'unauthenticated');
    expect(mockSubmitJob).not.toHaveBeenCalled();
  });

  it('缺 Idempotency-Key header → 400 validation', async () => {
    const res = await POST(postRequest({ idempotencyKey: null }));
    await expectErrorEnvelope(res, 400, 'validation');
    expect(mockSubmitJob).not.toHaveBeenCalled();
  });

  it('非 JSON body → 400 validation', async () => {
    const res = await POST(postRequest({ rawBody: 'not-json{' }));
    await expectErrorEnvelope(res, 400, 'validation');
    expect(mockSubmitJob).not.toHaveBeenCalled();
  });

  it('坏 body(空 capability)→ 400 validation,issues 入 details', async () => {
    const res = await POST(
      postRequest({ body: { ...VALID_BODY, capability: '' } })
    );
    const envelope = await expectErrorEnvelope(res, 400, 'validation');
    expect(envelope.error.details).toBeTruthy();
    expect(mockSubmitJob).not.toHaveBeenCalled();
  });

  it('缺 input → 400 validation(镜像上游必填,不放行到 500)', async () => {
    const res = await POST(
      postRequest({
        body: {
          capability: 'image.i2i',
          canonicalModelId: 'gemini-3-pro-image',
        },
      })
    );
    await expectErrorEnvelope(res, 400, 'validation');
    expect(mockSubmitJob).not.toHaveBeenCalled();
  });

  it.each(['directorShotId', 'directorShotSpecRevisionId', 'directorStoryId'])(
    'rejects %s on the legacy endpoint before paid submission',
    async (tag) => {
      const res = await POST(
        postRequest({
          body: {
            ...VALID_BODY,
            input: { ...VALID_BODY.input, toolParams: { [tag]: 'forged' } },
          },
        })
      );
      const envelope = await expectErrorEnvelope(res, 400, 'validation');
      expect(envelope.error.message).toContain('/api/forms/creations/');
      expect(mockSubmitJob).not.toHaveBeenCalled();
    }
  );

  it('限流命中 → 429 rate_limited(retry-after 秒转 retryAfterMs)', async () => {
    mockRateLimit.mockResolvedValue(
      Response.json(
        { error: 'too_many_requests' },
        { status: 429, headers: { 'retry-after': '2' } }
      )
    );
    const res = await POST(postRequest());
    const envelope = await expectErrorEnvelope(res, 429, 'rate_limited');
    expect(envelope.error.retryable).toBe(true);
    expect(envelope.error.retryAfterMs).toBe(2000);
    expect(mockSubmitJob).not.toHaveBeenCalled();
  });

  it('202 accepted → 200 itemEnvelope(JobSubmitResult),身份取自 session', async () => {
    mockSubmitJob.mockResolvedValue({
      status: 202,
      body: { jobId: 'job-1', state: 'ACCEPTED', acceptMs: 12, enqueued: true },
    });
    const res = await POST(postRequest());
    expect(res.status).toBe(200);
    const envelope = itemEnvelope(JobSubmitResult).parse(await res.json());
    // 只透出契约字段:acceptMs/enqueued 不出网。
    expect(envelope.data).toEqual({ jobId: 'job-1', state: 'ACCEPTED' });
    expect(mockSubmitJob).toHaveBeenCalledWith({
      ownerType: 'user' as const,
      ownerId: 'user-1',
      createdByUserId: 'user-1',
      idempotencyKey: 'idem-1',
      capability: 'image.i2i',
      canonicalModelId: 'gemini-3-pro-image',
      input: { prompt: 'a tiny lighthouse' },
    });
  });

  it('白名单视频对(frame-to-video → veo-3.1-lite):duration / resolution / generate_audio 被服务端覆盖', async () => {
    mockSubmitJob.mockResolvedValue({
      status: 202,
      body: { jobId: 'job-2', state: 'ACCEPTED', acceptMs: 5, enqueued: true },
    });
    const res = await POST(
      postRequest({
        body: {
          capability: 'video.t2v',
          canonicalModelId: 'veo-3.1-lite',
          input: {
            prompt: 'waves',
            tool: 'frame-to-video',
            duration: 1,
            resolution: '1080p',
            generate_audio: true,
          },
        },
      })
    );
    expect(res.status).toBe(200);
    expect(mockSubmitJob).toHaveBeenCalledWith(
      expect.objectContaining({
        capability: 'video.t2v',
        canonicalModelId: 'veo-3.1-lite',
        input: {
          prompt: 'waves',
          tool: 'frame-to-video',
          duration: 4,
          resolution: '720p',
          generate_audio: false,
        },
      })
    );
  });

  it.each([
    {
      capability: 'video.t2v',
      canonicalModelId: 'veo-3.1',
      input: { prompt: 'pm probe', duration: 1 },
    },
    {
      capability: 'video.ref2v',
      canonicalModelId: 'wan-ref2v',
      input: { prompt: 'pm probe', duration: 1 },
    },
    {
      capability: 'video.edit',
      canonicalModelId: 'ltx-2.3-retake',
      input: {
        prompt: '',
        videoUrl: 'https://media.example.com/x.mp4',
        duration: 1,
        toolParams: {
          retakeMode: 'replace_audio',
          startTime: 0,
          retakeSeconds: 12,
        },
      },
    },
    // 能力与模型各自在表内、但不是同一条的错配对也拒。
    {
      capability: 'image.i2i',
      canonicalModelId: 'veo-3.1-lite',
      input: { prompt: 'x' },
    },
    {
      capability: 'image.t2i',
      canonicalModelId: 'stub-pixel',
      input: { prompt: 'x' },
    },
  ])(
    '非白名单对 $capability / $canonicalModelId → 400 validation,不调 submitJob',
    async (body) => {
      const res = await POST(postRequest({ body }));
      const envelope = await expectErrorEnvelope(res, 400, 'validation');
      expect(envelope.error.message).toContain('/api/forms/creations/');
      expect(envelope.error.details).toEqual({
        capability: body.capability,
        canonicalModelId: body.canonicalModelId,
      });
      expect(mockSubmitJob).not.toHaveBeenCalled();
    }
  );

  it('白名单视频对的 input 不是对象 → 400 validation', async () => {
    const res = await POST(
      postRequest({
        body: {
          capability: 'video.t2v',
          canonicalModelId: 'veo-3.1-lite',
          input: 'nope',
        },
      })
    );
    await expectErrorEnvelope(res, 400, 'validation');
    expect(mockSubmitJob).not.toHaveBeenCalled();
  });

  it('200 duplicate → 同样 200 成功信封(duplicate 不是错误)', async () => {
    mockSubmitJob.mockResolvedValue({
      status: 200,
      body: { jobId: 'job-1', state: 'RUNNING', duplicate: true, acceptMs: 3 },
    });
    const res = await POST(postRequest());
    expect(res.status).toBe(200);
    const envelope = itemEnvelope(JobSubmitResult).parse(await res.json());
    expect(envelope.data).toEqual({ jobId: 'job-1', state: 'RUNNING' });
  });

  it.each([
    {
      title: '402 → insufficient_credits',
      upstream: {
        status: 402,
        body: { result: { outcome: 'insufficient_credits' }, acceptMs: 4 },
      },
      httpStatus: 402,
      code: 'insufficient_credits',
    },
    {
      title: '409 → conflict',
      upstream: {
        status: 409,
        body: { result: { outcome: 'conflict' }, acceptMs: 4 },
      },
      httpStatus: 409,
      code: 'conflict',
    },
    {
      title: '422 → model_unavailable',
      upstream: {
        status: 422,
        body: {
          result: { outcome: 'model_unavailable', reason: 'MODEL_NOT_FOUND' },
          acceptMs: 4,
        },
      },
      httpStatus: 422,
      code: 'model_unavailable',
    },
    {
      title: '503 → accepts_disabled',
      upstream: {
        status: 503,
        body: { result: { outcome: 'accepts_disabled' }, acceptMs: 4 },
      },
      httpStatus: 503,
      code: 'accepts_disabled',
    },
  ])('$title', async ({ upstream, httpStatus, code }) => {
    mockSubmitJob.mockResolvedValue(upstream);
    const res = await POST(postRequest());
    await expectErrorEnvelope(res, httpStatus, code);
  });

  it('422 的 reason 放进 error.details', async () => {
    mockSubmitJob.mockResolvedValue({
      status: 422,
      body: {
        result: { outcome: 'model_unavailable', reason: 'NO_ACTIVE_PRICE' },
        acceptMs: 4,
      },
    });
    const res = await POST(postRequest());
    const envelope = await expectErrorEnvelope(res, 422, 'model_unavailable');
    expect(envelope.error.details).toEqual({ reason: 'NO_ACTIVE_PRICE' });
  });

  it('未知上游状态(如 secret 误配的 404)→ 500 internal', async () => {
    mockSubmitJob.mockResolvedValue({
      status: 404,
      body: { error: 'not found' },
    });
    const res = await POST(postRequest());
    await expectErrorEnvelope(res, 500, 'internal');
  });

  it('platform-client 抛错(env 未配置 fail-closed)→ 500 internal', async () => {
    mockSubmitJob.mockRejectedValue(
      new Error(
        'platform-client: PLATFORM_API_URL / PLATFORM_RPC_SECRET not configured'
      )
    );
    const res = await POST(postRequest());
    await expectErrorEnvelope(res, 500, 'internal');
  });
});

describe('GET /api/jobs/[id]', () => {
  beforeEach(() => {
    mockGetSignUser.mockResolvedValue(USER);
  });

  it('未登录 → 401 unauthenticated,不触上游', async () => {
    mockGetSignUser.mockResolvedValue(undefined);
    const res = await getJob('job-1');
    await expectErrorEnvelope(res, 401, 'unauthenticated');
    expect(mockGetJobBundle).not.toHaveBeenCalled();
  });

  it('bundle 不存在 → 404 not_found', async () => {
    mockGetJobBundle.mockResolvedValue(null);
    const res = await getJob('job-x');
    await expectErrorEnvelope(res, 404, 'not_found');
    expect(mockGetJobBundle).toHaveBeenCalledWith('job-x');
  });

  it('owner 不符 → 同形 404(不泄露存在性)', async () => {
    // 先取「真不存在」的 404 响应体作基准……
    mockGetJobBundle.mockResolvedValue(null);
    const missingBody = await (await getJob('job-1')).json();
    mockGetJobBundle.mockResolvedValue({
      ...BUNDLE,
      job: { ...BUNDLE.job, ownerId: 'someone-else' },
    });
    const res = await getJob('job-1');
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual(missingBody);
  });

  it('成功 → 200 itemEnvelope(JobSnapshot) 投影正确', async () => {
    mockGetJobBundle.mockResolvedValue(BUNDLE);
    const before = Date.now();
    const res = await getJob('job-1');
    const after = Date.now();
    expect(res.status).toBe(200);
    const envelope = itemEnvelope(JobSnapshot).parse(await res.json());
    const { updatedAt, ...projected } = envelope.data;
    expect(projected).toEqual({
      jobId: 'job-1',
      state: 'SUCCEEDED',
      errorCode: null,
      providerMessage: null,
      assetRefs: ['gen/job-1/a1/o0.png'],
      reservation: { id: 'res-1', state: 'CAPTURED', credits: 2 },
    });
    expect(updatedAt).toBeGreaterThanOrEqual(before);
    expect(updatedAt).toBeLessThanOrEqual(after);
  });

  it('platform-client 抛错 → 500 internal', async () => {
    mockGetJobBundle.mockRejectedValue(new Error('upstream 503'));
    const res = await getJob('job-1');
    await expectErrorEnvelope(res, 500, 'internal');
  });

  it('出错日志带 jobId 与出错段(LQW-231:线上按单号对日志)', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      mockGetJobBundle.mockRejectedValue(new Error('upstream 503'));
      const res = await getJob('job-42');
      await expectErrorEnvelope(res, 500, 'internal');
      expect(spy).toHaveBeenCalledWith(
        '[api/jobs/:id] read failed',
        { jobId: 'job-42', stage: 'upstream' },
        expect.any(Error)
      );

      spy.mockClear();
      mockGetSignUser.mockRejectedValue(new Error('session read failed'));
      const res2 = await getJob('job-43');
      await expectErrorEnvelope(res2, 500, 'internal');
      expect(spy).toHaveBeenCalledWith(
        '[api/jobs/:id] read failed',
        { jobId: 'job-43', stage: 'auth' },
        expect.any(Error)
      );
    } finally {
      spy.mockRestore();
    }
  });
});
