// @vitest-environment jsdom
/**
 * useJobAssets 行为测试 —— 产物读面 hook。
 *
 * 这个 hook 的三条易回归性质:
 *   ① 只在终态成功后取一次(生成中/失败态不发请求 —— 那是白烧签名调用)
 *   ② 同一 jobId 不重复取(re-render 频繁,重复取会打爆 assets 端点)
 *   ③ 切任务时旧产物**立刻**消失(否则新任务生成期间界面还挂着上一个视频,
 *      用户会以为新视频秒出)
 * fetch 用全局桩驱动,不 mock hook 内部实现。
 */
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useJobAssets } from '@/shared/hooks/use-job-assets';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

const assetEnvelope = (urls: string[]) => ({
  success: true,
  data: {
    assets: urls.map((url, i) => ({
      r2Key: `gen/j/a1/o${i}.mp4`,
      contentType: 'video/mp4',
      bytes: 1024,
      url,
    })),
    expiresInSeconds: 600,
  },
});

function stubFetch(bodyFor: (url: string) => unknown) {
  const calls: string[] = [];
  const mock = vi.fn(async (input: unknown) => {
    const url = String(input);
    calls.push(url);
    return {
      ok: true,
      status: 200,
      json: async () => bodyFor(url),
    } as unknown as Response;
  });
  vi.stubGlobal('fetch', mock);
  return calls;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('useJobAssets', () => {
  it('终态成功后取一次并产出资产', async () => {
    const calls = stubFetch(() =>
      assetEnvelope(['https://r2.test/a.mp4?sig=1'])
    );
    const { result } = renderHook(() => useJobAssets('job-1', 'completed'));

    expect(result.current.loading).toBe(true);
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.assets).toHaveLength(1);
    expect(result.current.assets[0].url).toBe('https://r2.test/a.mp4?sig=1');
    expect(calls).toEqual(['/api/jobs/job-1/assets']);
  });

  it('生成中与失败态都不发请求', async () => {
    const calls = stubFetch(() => assetEnvelope([]));
    const { rerender } = renderHook(
      ({ s }: { s: string }) => useJobAssets('job-1', s),
      { initialProps: { s: 'generating' } }
    );
    rerender({ s: 'pending' });
    rerender({ s: 'failed' });
    expect(calls).toEqual([]);
  });

  it('jobId 为 null 时不发请求', () => {
    const calls = stubFetch(() => assetEnvelope([]));
    renderHook(() => useJobAssets(null, 'completed'));
    expect(calls).toEqual([]);
  });

  it('同一 jobId 多次 re-render 只取一次', async () => {
    const calls = stubFetch(() => assetEnvelope(['https://r2.test/a.mp4']));
    const { result, rerender } = renderHook(() =>
      useJobAssets('job-1', 'completed')
    );
    await waitFor(() => expect(result.current.loading).toBe(false));
    rerender();
    rerender();
    rerender();
    expect(calls).toHaveLength(1);
  });

  it('切到新任务时旧产物立刻消失，并为新任务重新取', async () => {
    const calls = stubFetch((url) =>
      url.includes('job-1')
        ? assetEnvelope(['https://r2.test/old.mp4'])
        : assetEnvelope(['https://r2.test/new.mp4'])
    );
    const { result, rerender } = renderHook(
      ({ id, s }: { id: string; s: string }) => useJobAssets(id, s),
      { initialProps: { id: 'job-1', s: 'completed' } }
    );
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.assets[0].url).toBe('https://r2.test/old.mp4');

    // 新任务刚提交:还在生成中,旧产物必须已经不在了。
    rerender({ id: 'job-2', s: 'generating' });
    expect(result.current.assets).toHaveLength(0);

    rerender({ id: 'job-2', s: 'completed' });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.assets[0].url).toBe('https://r2.test/new.mp4');
    expect(calls).toEqual([
      '/api/jobs/job-1/assets',
      '/api/jobs/job-2/assets',
    ]);
  });

  it('错误信封转成可见错误，而不是静默空列表', async () => {
    stubFetch(() => ({ success: false, error: { code: 'internal' } }));
    const { result } = renderHook(() => useJobAssets('job-1', 'completed'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBe('产物读取失败');
    expect(result.current.assets).toHaveLength(0);
  });

  it('网络异常同样转成可见错误', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('network down');
      })
    );
    const { result } = renderHook(() => useJobAssets('job-1', 'completed'));
    await waitFor(() => expect(result.current.error).toBe('产物读取失败'));
    expect(result.current.loading).toBe(false);
  });
});
