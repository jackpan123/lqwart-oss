// @vitest-environment happy-dom

/**
 * LQW-66:
 * - 7-5 视频封面取帧失败按 2 / 5 / 10 / 20 秒重试四次(带无害查询参数避缓存),
 *   四次都失败才收骨架;有上限;卸载清定时器。
 * - 7-3 在途卡的模型名是声明位:图片面(缺省)仍显示,视频面传 false 才藏。
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  VIDEO_COVER_RETRY_DELAYS_MS,
  VideoCoverImage,
  videoCoverRetrySrc,
} from '@/shared/blocks/image-suite/asset-card';
import { videoFrameUrl } from '@/shared/blocks/image-suite/asset-url';

vi.mock('@/core/i18n/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock('@/shared/hooks/use-generation-job', () => ({
  useGenerationJob: () => ({ status: 'processing' }),
}));

const { LiveGenerationCell } = await import(
  '@/shared/blocks/image-suite/generation-cell'
);

const FRAME_SRC = videoFrameUrl('https://media.example.com/gen/job-1/a1/o0.mp4', 640);

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const skeleton = () => container.querySelector('.animate-pulse');
const img = () => container.querySelector('img') as HTMLImageElement;
const fail = () =>
  act(() => {
    img().dispatchEvent(new Event('error'));
  });

describe('VideoCoverImage 取帧重试(7-5)', () => {
  it('video cover retries at 2/5/10/20s with a cache-busting param, then gives up (bounded)', () => {
    vi.useFakeTimers();
    act(() => root.render(<VideoCoverImage src={FRAME_SRC} />));
    expect(VIDEO_COVER_RETRY_DELAYS_MS).toEqual([2000, 5000, 10000, 20000]);
    expect(img().getAttribute('src')).toBe(FRAME_SRC);

    VIDEO_COVER_RETRY_DELAYS_MS.forEach((delay, index) => {
      fail();
      // 失败后骨架仍在,等定时器到点才换源。
      expect(skeleton()).not.toBeNull();
      act(() => vi.advanceTimersByTime(delay - 1));
      expect(img().getAttribute('src')).toBe(
        videoCoverRetrySrc(FRAME_SRC, index)
      );
      act(() => vi.advanceTimersByTime(1));
      expect(img().getAttribute('src')).toBe(
        videoCoverRetrySrc(FRAME_SRC, index + 1)
      );
      expect(img().getAttribute('src')).toContain(`cover_retry=${index + 1}`);
    });

    // 第五次失败:上限已到,收骨架,不再挂定时器。
    fail();
    expect(skeleton()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
    act(() => vi.advanceTimersByTime(60_000));
    expect(img().getAttribute('src')).toBe(videoCoverRetrySrc(FRAME_SRC, 4));
  });

  it('a retry that loads settles the skeleton', () => {
    vi.useFakeTimers();
    act(() => root.render(<VideoCoverImage src={FRAME_SRC} />));
    fail();
    act(() => vi.advanceTimersByTime(2000));
    act(() => {
      img().dispatchEvent(new Event('load'));
    });
    expect(skeleton()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('clears the pending retry timer on unmount', () => {
    vi.useFakeTimers();
    act(() => root.render(<VideoCoverImage src={FRAME_SRC} />));
    fail();
    expect(vi.getTimerCount()).toBe(1);
    act(() => root.render(<div />));
    expect(vi.getTimerCount()).toBe(0);
  });

  it('retry param appends with & when the source already has a query', () => {
    expect(videoCoverRetrySrc('https://x.test/a.jpg', 0)).toBe(
      'https://x.test/a.jpg'
    );
    expect(videoCoverRetrySrc('https://x.test/a.jpg', 2)).toBe(
      'https://x.test/a.jpg?cover_retry=2'
    );
    expect(videoCoverRetrySrc('https://x.test/a.jpg?w=1', 1)).toBe(
      'https://x.test/a.jpg?w=1&cover_retry=1'
    );
  });
});

describe('LiveGenerationCell 模型名(7-3)', () => {
  it('image-suite generating cell still shows the model name by default', () => {
    act(() =>
      root.render(
        <LiveGenerationCell
          jobId="job-image"
          modelName="Nano Banana Pro"
          onSettled={() => {}}
        />
      )
    );
    expect(container.textContent).toContain('Generating');
    expect(container.textContent).toContain('Nano Banana Pro');
  });

  it('video cell with showModelName={false} renders only ring + seconds + Generating', () => {
    act(() =>
      root.render(
        <LiveGenerationCell
          jobId="job-video"
          modelName="PixVerse V6"
          showModelName={false}
          onSettled={() => {}}
        />
      )
    );
    expect(container.textContent).toContain('Generating');
    expect(container.textContent).not.toContain('PixVerse V6');
  });
});
