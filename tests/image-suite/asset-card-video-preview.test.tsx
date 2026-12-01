// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  AssetCard,
  VIDEO_COVER_RETRY_DELAYS_MS,
  VideoCoverImage,
} from '@/shared/blocks/image-suite/asset-card';
import { videoFrameUrl } from '@/shared/blocks/image-suite/asset-url';
import type { AssetLibraryItem } from '@/shared/contracts/asset-library';

vi.mock('@/core/i18n/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

/**
 * 源地址必须落在 media.example.com 上:`videoFrameUrl` 对非 media 域**原样返回**
 * (变换端点只认自己账户下的源)。换成随便一个域,这条用例就退化成「断言 src
 * 等于原件」—— 取帧接没接上都测不出来。
 */
const VIDEO_URL = 'https://media.example.com/gen/job-1/a1/o0.mp4';

/** 卡宽;封面按 2× 取帧(retina),下面的 640 是它算出来的。 */
const CARD_WIDTH = 320;

const VIDEO_ITEM: AssetLibraryItem = {
  id: 'video-1',
  createdAt: 1_754_000_000_000,
  groupKey: '2026-08',
  kind: 'video',
  contentType: 'video/mp4',
  url: VIDEO_URL,
  thumbUrl: null,
  width: 1280,
  height: 720,
  durationMs: 4_000,
  resolutionLabel: null,
  prompt: 'A lighthouse at dawn',
  title: null,
  modelSlug: null,
  toolSlug: null,
  favorite: false,
  labelIds: [],
  folderId: null,
  jobId: null,
  source: 'kernel',
};

const NOOP = () => undefined;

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
  vi.unstubAllGlobals();
});

function renderCard(item: AssetLibraryItem) {
  act(() =>
    root.render(
      <AssetCard
        item={item}
        width={CARD_WIDTH}
        height={180}
        selected={false}
        useMenuOpen={false}
        cardMenuOpen={false}
        onToggleSelect={NOOP}
        onToggleFavorite={NOOP}
        onUseMenuOpenChange={NOOP}
        onCardMenuOpenChange={NOOP}
      />
    )
  );
}

describe('AssetCard video preview', () => {
  it('covers a thumbnail-less video with an edge-extracted frame, not the mp4', () => {
    renderCard(VIDEO_ITEM);

    /*
     * 这一行是这条用例的正主(2026-08-17 实测修正):封面曾是
     * `<video preload="metadata">`,一屏 20 张卡 = 20 段整片 mp4 同时下载,
     * 全部停在 readyState=0、卡面一片黑。回到 <video> 就是回到那个故障。
     */
    expect(container.querySelector('video')).toBeNull();

    const cover = container.querySelector('img');
    expect(cover).not.toBeNull();
    expect(cover?.getAttribute('src')).toBe(
      videoFrameUrl(VIDEO_URL, CARD_WIDTH * 2)
    );
    // 与上一条互补:上一条只钉住「和 helper 一致」,这两条钉住 helper 本身
    // 仍在做边缘取帧、且宽度是 2× 卡宽 —— helper 被掏空也照样红。
    expect(cover?.getAttribute('src')).toContain('/cdn-cgi/media/mode=frame');
    expect(cover?.getAttribute('src')).toContain('width=640');
    expect(cover?.getAttribute('loading')).toBe('lazy');
  });

  it('keeps using the thumbnail image when a video asset has one', () => {
    const thumbUrl = 'https://media.example.com/video-thumbnail.webp';

    renderCard({ ...VIDEO_ITEM, thumbUrl });

    expect(container.querySelector('video')).toBeNull();
    expect(container.querySelector('img')?.getAttribute('src')).toBe(thumbUrl);
  });
});

/**
 * 骨架的意义见 `VideoCoverImage` 头注:取帧是实时转码,冷缓存首拍要好几秒,
 * 这几秒里卡面是纯黑 —— 一屏视频看起来像「空的」。所以「加载中」必须与
 * 「没内容」长得不一样,而且**失败也要停**(永动的微光比黑格子更误导)。
 */
describe('VideoCoverImage loading skeleton', () => {
  const FRAME_SRC = videoFrameUrl(VIDEO_URL, 640);

  /** 骨架是 aria-hidden 的纯装饰,只能按类名找。 */
  const skeleton = () => container.querySelector('.animate-pulse');

  function renderCover() {
    act(() => root.render(<VideoCoverImage src={FRAME_SRC} />));
    const img = container.querySelector('img');
    expect(img).not.toBeNull();
    expect(skeleton()).not.toBeNull();
    expect(skeleton()?.getAttribute('aria-hidden')).toBe('true');
    return img as HTMLImageElement;
  }

  it('shows a pulsing placeholder until the frame loads', () => {
    const img = renderCover();

    act(() => {
      img.dispatchEvent(new Event('load'));
    });

    expect(skeleton()).toBeNull();
    expect(container.querySelector('img')).not.toBeNull();
  });

  it('drops the placeholder once the frame has failed through every retry', () => {
    // LQW-66:失败先按 VIDEO_COVER_RETRY_DELAYS_MS 重试,用完才收骨架
    // (重试细节见 video-cover-retry.test.tsx)。
    vi.useFakeTimers();
    renderCover();

    for (const delay of VIDEO_COVER_RETRY_DELAYS_MS) {
      act(() => {
        container.querySelector('img')?.dispatchEvent(new Event('error'));
      });
      expect(skeleton()).not.toBeNull();
      act(() => vi.advanceTimersByTime(delay));
    }
    act(() => {
      container.querySelector('img')?.dispatchEvent(new Event('error'));
    });

    expect(skeleton()).toBeNull();
    vi.useRealTimers();
  });
});
