// @vitest-environment happy-dom
/**
 * LQW-173:生成中卡片的超时提示。
 *
 * 挂真实 LiveGenerationCell(不 mock 组件本体,也不 mock useGenerationJob),
 * 只把数据源桩掉:SSE 关掉走轮询,fetch 回放 RUNNING 快照;fake timers 推进
 * 组件自己的每秒计时。
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  LiveGenerationCell,
  SLOW_CELL_HINT,
} from '@/shared/blocks/image-suite/generation-cell';

let container: HTMLDivElement;
let root: Root;
let jobState: string;

function snapshot(jobId: string, state: string) {
  return {
    success: true,
    data: {
      jobId,
      state,
      errorCode: null,
      providerMessage: null,
      assetRefs: state === 'SUCCEEDED' ? [`gen/${jobId}/a1/o0.png`] : [],
      reservation: null,
      updatedAt: 1_722_700_000_000,
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'],
  });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubEnv('NEXT_PUBLIC_SSE_DISABLED', '1');
  jobState = 'RUNNING';
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown) => {
      const jobId = String(input).split('/').pop() ?? 'unknown';
      return {
        ok: true,
        status: 200,
        json: async () => snapshot(jobId, jobState),
      };
    })
  );
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

async function advance(seconds: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(seconds * 1000);
  });
}

const cell = () =>
  document.body.querySelector<HTMLElement>('[data-testid="generation-cell"]');
const hint = () =>
  document.body.querySelector<HTMLElement>(
    '[data-testid="generation-cell-slow"]'
  );

describe('LiveGenerationCell · 超时提示(LQW-173)', () => {
  it('estimatedSeconds=45:1.2 倍时不出提示,过 1.75 倍出现原文', async () => {
    await act(async () =>
      root.render(
        <LiveGenerationCell
          jobId="job-img"
          modelName="Seedream"
          estimatedSeconds={45}
          onSettled={() => undefined}
        />
      )
    );
    await advance(0);
    expect(cell()?.dataset.phase).toBe('generating');

    await advance(45 * 1.2);
    expect(hint()).toBeNull();
    expect(cell()?.textContent).not.toContain('Taking longer');
    // 原有态不变:仍是 Generating。
    expect(cell()?.textContent).toContain('Generating');

    await advance(45 * 1.75 - 45 * 1.2 + 1);
    expect(hint()?.textContent).toBe(SLOW_CELL_HINT);
    expect(SLOW_CELL_HINT).toBe(
      "Taking longer than usual. Safe to leave — it'll land in your library."
    );
    expect(cell()?.textContent).toContain('Generating');
  });

  it('不传 estimatedSeconds 走缺省 60:72s 无提示,105s 出提示', async () => {
    await act(async () =>
      root.render(
        <LiveGenerationCell
          jobId="job-default"
          modelName="Model"
          onSettled={() => undefined}
        />
      )
    );
    await advance(72);
    expect(hint()).toBeNull();
    await advance(105 - 72);
    expect(hint()).not.toBeNull();
  });

  it('video 档 180:阈值内(216s)不出提示,315s 出提示;排队态也照样计时', async () => {
    jobState = 'ACCEPTED';
    await act(async () =>
      root.render(
        <LiveGenerationCell
          jobId="job-video"
          modelName="Kling"
          showModelName={false}
          estimatedSeconds={180}
          onSettled={() => undefined}
        />
      )
    );
    await advance(180 * 1.2);
    expect(cell()?.dataset.phase).toBe('queued');
    expect(hint()).toBeNull();
    await advance(180 * 1.75 - 180 * 1.2);
    expect(hint()).not.toBeNull();
    expect(cell()?.textContent).toContain('Queued');
  });

  it('阈值内完成:终态照常回调父层,提示从未出现', async () => {
    const settled = vi.fn();
    await act(async () =>
      root.render(
        <LiveGenerationCell
          jobId="job-fast"
          modelName="Seedream"
          estimatedSeconds={45}
          onSettled={settled}
        />
      )
    );
    await advance(20);
    jobState = 'SUCCEEDED';
    // 轮询退避最长一拍内能收到终态。
    await advance(40);
    expect(settled).toHaveBeenCalledTimes(1);
    expect(settled.mock.calls[0][0]).toBe('job-fast');
    expect(settled.mock.calls[0][1].status).toBe('completed');
    expect(hint()).toBeNull();
  });
});
