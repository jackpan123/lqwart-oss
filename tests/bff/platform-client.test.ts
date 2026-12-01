/**
 * platform-client 单测(真实现,fetch 打桩):钉三条安全/语义线——
 * ① env 缺失 fail-closed(不发请求直接抛);② secret 走 x-platform-secret
 * header、不进 URL;③ jobs.get 的 404→null 与非 2xx 抛错语义。
 */
import { getJobBundle, submitJob } from '@/shared/lib/platform-client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fetchMock = vi.fn<typeof fetch>();

const SUBMIT_PARAMS = {
  ownerId: 'user-1',
  createdByUserId: 'user-1',
  idempotencyKey: 'idem-1',
  capability: 'image.t2i',
  canonicalModelId: 'stub-pixel',
  input: { prompt: 'hi' },
};

const BUNDLE_JSON = {
  job: {
    id: 'job-1',
    ownerId: 'user-1',
    state: 'RUNNING',
    errorCode: null,
    attemptCount: 1,
    currentInstanceId: 'inst-1',
  },
  reservation: { id: 'res-1', state: 'HELD', credits: 1 },
  dispatch: {
    state: 'ENQUEUED',
    generation: 1,
    attempts: 1,
    taskName: 't1',
    enqueuedAt: '2026-08-04T00:00:00.000Z',
    lastError: null,
  },
  assets: [],
};

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  vi.stubEnv('PLATFORM_API_URL', 'https://platform-api.test/');
  vi.stubEnv('PLATFORM_RPC_SECRET', 'pfs-test-secret');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('platform-client fail-closed env 门', () => {
  it.each(['PLATFORM_API_URL', 'PLATFORM_RPC_SECRET'])(
    '%s 未配置 → 两个方法都抛明确错误且不发请求',
    async (name) => {
      vi.stubEnv(name, '');
      await expect(submitJob(SUBMIT_PARAMS)).rejects.toThrow(
        /PLATFORM_API_URL \/ PLATFORM_RPC_SECRET not configured/
      );
      await expect(getJobBundle('job-1')).rejects.toThrow(
        /not configured/
      );
      expect(fetchMock).not.toHaveBeenCalled();
    }
  );
});

describe('submitJob', () => {
  it('POST /rpc/jobs.accept:secret 在 header、不在 URL;返回 {status, body}', async () => {
    fetchMock.mockResolvedValue(
      Response.json(
        { jobId: 'job-1', state: 'ACCEPTED', acceptMs: 9, enqueued: true },
        { status: 202 }
      )
    );
    const out = await submitJob(SUBMIT_PARAMS);
    expect(out.status).toBe(202);
    expect(out.body).toMatchObject({ jobId: 'job-1', state: 'ACCEPTED' });

    const [url, init] = fetchMock.mock.calls[0]!;
    // 基址尾斜杠折叠,不出现 //rpc。
    expect(url).toBe('https://platform-api.test/rpc/jobs.accept');
    expect(String(url)).not.toContain('pfs-test-secret');
    const headers = new Headers(init?.headers);
    expect(headers.get('x-platform-secret')).toBe('pfs-test-secret');
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(String(init?.body))).toEqual(SUBMIT_PARAMS);
  });

  it('上游响应体不可解析 → body=null,status 原样透传', async () => {
    fetchMock.mockResolvedValue(new Response('oops', { status: 500 }));
    const out = await submitJob(SUBMIT_PARAMS);
    expect(out).toEqual({ status: 500, body: null });
  });
});

describe('getJobBundle', () => {
  it('200 → JobBundle.parse 通过并返回', async () => {
    fetchMock.mockResolvedValue(Response.json(BUNDLE_JSON, { status: 200 }));
    const bundle = await getJobBundle('job-1');
    expect(bundle?.job.ownerId).toBe('user-1');
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://platform-api.test/rpc/jobs.get?id=job-1');
    expect(new Headers(init?.headers).get('x-platform-secret')).toBe(
      'pfs-test-secret'
    );
  });

  it('404 → null(job 不存在与上游 secret 门同形,读面语义)', async () => {
    fetchMock.mockResolvedValue(
      Response.json({ error: 'job not found' }, { status: 404 })
    );
    await expect(getJobBundle('missing')).resolves.toBeNull();
  });

  it('非 2xx 非 404(如 503 db_not_configured)→ 抛错', async () => {
    fetchMock.mockResolvedValue(
      Response.json({ error: 'db_not_configured' }, { status: 503 })
    );
    await expect(getJobBundle('job-1')).rejects.toThrow(/503/);
  });

  it('id 走 URL 编码(防查询串注入)', async () => {
    fetchMock.mockResolvedValue(
      Response.json({ error: 'job not found' }, { status: 404 })
    );
    await getJobBundle('a/b?c=d');
    const [url] = fetchMock.mock.calls[0]!;
    expect(url).toBe(
      'https://platform-api.test/rpc/jobs.get?id=a%2Fb%3Fc%3Dd'
    );
  });
});
