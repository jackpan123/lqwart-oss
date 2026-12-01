// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AssetTemplatesView } from '@/shared/blocks/image-suite/asset-templates-view';
import type {
  TemplatePage,
  TemplatePreset,
} from '@/shared/blocks/image-suite/template-presets';

vi.mock('next/image', () => ({
  default: ({
    unoptimized,
    alt = '',
    ...props
  }: React.ComponentProps<'img'> & { unoptimized?: boolean }) => (
    // eslint-disable-next-line @next/next/no-img-element -- isolated DOM contract test
    <img
      {...props}
      alt={alt}
      data-unoptimized={unoptimized ? 'true' : undefined}
    />
  ),
}));

class StubResizeObserver {
  constructor(private readonly callback: ResizeObserverCallback) {}

  observe(target: Element) {
    this.callback(
      [
        {
          target,
          contentRect: { width: 700 },
        } as unknown as ResizeObserverEntry,
      ],
      this as unknown as ResizeObserver
    );
  }

  disconnect() {}
}

const PRESETS: TemplatePreset[] = [
  {
    id: 'one',
    name: '',
    poster: 'https://media.example/one.webp',
    posterWidth: 2304,
    posterHeight: 4096,
    prompt: 'First prompt',
    canonicalModelId: 'seedream-5.0-lite',
    aspectRatio: '9:16',
    resolutionTier: '3K',
    imageCount: 4,
    autoPolish: false,
    resourceType: 'image',
    tool: 'text-to-image',
  },
  {
    id: 'two',
    name: '',
    poster: 'https://media.example/two.webp',
    posterWidth: 3072,
    posterHeight: 5504,
    prompt: 'Second prompt',
    resourceType: 'image',
    tool: 'text-to-image',
  },
];

const VIDEO_PRESET: TemplatePreset = {
  id: 'vid',
  name: 'Cookie Retro',
  poster: 'https://media.example/vid.webp',
  posterWidth: 512,
  posterHeight: 288,
  videoUrl: 'https://media.example/vid.mp4',
  prompt: 'A retro snack commercial',
  resourceType: 'video',
  tool: 'text-to-video',
  formId: 'byte-plus-seedance-2:text2video',
  originInput: {
    duration: 15,
    aspectRatio: '16:9',
    resolution: '720p',
    generateAudio: true,
  },
};

let container: HTMLDivElement;
let root: Root;

let fetchMock: ReturnType<typeof vi.fn>;
let playSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', StubResizeObserver);
  // 测试 DOM 没有真播放器:卡片 ref 里的 play() 不打桩会抛/刷「Not implemented」。
  playSpy = vi
    .spyOn(HTMLMediaElement.prototype, 'play')
    .mockImplementation(() => Promise.resolve());
  fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.startsWith('/api/templates/intro')) {
      return new Response(JSON.stringify({ intro: null }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response(
      JSON.stringify({
        items: PRESETS,
        nextCursor: 'next-page',
        hasMore: true,
      } satisfies TemplatePage),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  });
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(window, 'matchMedia').mockReturnValue({
    matches: false,
  } as MediaQueryList);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe('AssetTemplatesView', () => {
  it('renders the live posters, reference hero and applies the exact recipe', async () => {
    const onApply = vi.fn();
    await act(async () => {
      root.render(
        <AssetTemplatesView
          hero={{
            title: 'Create Image',
            subtitle: 'Describe an image and generate it',
          }}
          filters={{ resourceType: 'image', tools: ['text-to-image'] }}
          onApply={onApply}
        />
      );
    });

    expect(
      Array.from(container.querySelectorAll('img')).map((image) => image.src)
    ).toEqual(PRESETS.map((preset) => preset.poster));
    expect(container.querySelectorAll('video')).toHaveLength(0);
    expect(container.textContent).toContain('Load More');

    const [listUrl] = fetchMock.mock.calls
      .map((call) => call[0] as string)
      .filter((url) => url.startsWith('/api/templates?'));
    expect(listUrl).toContain('resourceType=image');
    expect(listUrl).toContain('tool=text-to-image');

    const recreate = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent === 'Recreate'
    );
    expect(recreate).toBeDefined();
    act(() => recreate?.click());
    expect(onApply).toHaveBeenCalledWith(PRESETS[0]);
  });

  it('ignores a stale list response that resolves after filters changed mid-flight', async () => {
    const staleItems: TemplatePreset[] = [PRESETS[0]];
    const freshItems: TemplatePreset[] = [PRESETS[1]];
    let resolveStale: (response: Response) => void = () => {};

    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith('/api/templates/intro')) {
        return new Response(JSON.stringify({ intro: null }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      // 首批筛选(text-to-image)的响应故意挂起,直到测试显式放行 ——
      // 这里在模拟「切工具面时上一批还没落地」。
      if (url.includes('tool=text-to-image')) {
        return new Promise<Response>((resolve) => {
          resolveStale = resolve;
        });
      }
      return new Response(
        JSON.stringify({
          items: freshItems,
          nextCursor: null,
          hasMore: false,
        } satisfies TemplatePage),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    });

    await act(async () => {
      root.render(
        <AssetTemplatesView
          hero={null}
          filters={{ resourceType: 'image', tools: ['text-to-image'] }}
          onApply={vi.fn()}
        />
      );
    });

    // 首批请求已经发出、还挂着 —— 换筛选,模拟工作台不卸载切工具面。
    await act(async () => {
      root.render(
        <AssetTemplatesView
          hero={null}
          filters={{ resourceType: 'image', tools: ['image-to-video'] }}
          onApply={vi.fn()}
        />
      );
    });

    // 第二批(新筛选)已经落地。
    expect(
      Array.from(container.querySelectorAll('img')).map((image) => image.src)
    ).toEqual(freshItems.map((preset) => preset.poster));

    // 现在放行第一批(旧筛选)的响应 —— 它必须被判定成过期,不许覆盖列表。
    await act(async () => {
      resolveStale(
        new Response(
          JSON.stringify({
            items: staleItems,
            nextCursor: 'stale-cursor',
            hasMore: true,
          } satisfies TemplatePage),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      );
    });

    expect(
      Array.from(container.querySelectorAll('img')).map((image) => image.src)
    ).toEqual(freshItems.map((preset) => preset.poster));
  });

  it('derives SETTINGS chips for a video preset and plays the video with controls in the detail dialog', async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith('/api/templates/intro')) {
        return new Response(JSON.stringify({ intro: null }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          items: [VIDEO_PRESET],
          nextCursor: null,
          hasMore: false,
        } satisfies TemplatePage),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    });

    await act(async () => {
      root.render(
        <AssetTemplatesView
          hero={null}
          filters={{ resourceType: 'video', tools: ['text-to-video'] }}
          onApply={vi.fn()}
        />
      );
    });

    // 点卡片本体(不是 Recreate 钮)开详情弹层。
    const cardOpen = container.querySelector<HTMLButtonElement>(
      '[data-testid="template-card-open"]'
    );
    expect(cardOpen).toBeTruthy();
    act(() => cardOpen?.click());

    const dialog = document.querySelector('[role="dialog"]') as HTMLElement;
    expect(dialog).toBeTruthy();
    expect(dialog.textContent).toContain('SETTINGS');
    for (const chip of ['Seedance 2.0', '15s', '16:9', '720p', 'Audio On']) {
      expect(dialog.textContent).toContain(chip);
    }
    const video = dialog.querySelector('video') as HTMLVideoElement;
    expect(video).toBeTruthy();
    expect(video.getAttribute('src')).toBe('https://media.example/vid.mp4');
    expect(video.hasAttribute('controls')).toBe(true);
  });

  it('never prints the template name on the card, only inside the detail dialog', async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith('/api/templates/intro')) {
        return new Response(JSON.stringify({ intro: null }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          items: [VIDEO_PRESET],
          nextCursor: null,
          hasMore: false,
        } satisfies TemplatePage),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    });

    await act(async () => {
      root.render(
        <AssetTemplatesView
          hero={null}
          filters={{ resourceType: 'video', tools: ['text-to-video'] }}
          onApply={vi.fn()}
        />
      );
    });

    const card = container.querySelector('.group') as HTMLElement;
    expect(card).toBeTruthy();
    expect(card.textContent).not.toContain('Cookie Retro');
    expect(card.textContent?.trim()).toBe('Recreate');
  });

  it('mounts the card video only while hovering and plays it explicitly', async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith('/api/templates/intro')) {
        return new Response(JSON.stringify({ intro: null }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          items: [VIDEO_PRESET],
          nextCursor: null,
          hasMore: false,
        } satisfies TemplatePage),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    });

    await act(async () => {
      root.render(
        <AssetTemplatesView
          hero={null}
          filters={{ resourceType: 'video', tools: ['text-to-video'] }}
          onApply={vi.fn()}
        />
      );
    });

    // 静止态一个 <video> 都不许有:一屏几十张卡各挂一个就是几十段 mp4 同时下载。
    expect(container.querySelector('video')).toBeNull();

    const card = container.querySelector('.group') as HTMLElement;
    expect(card).toBeTruthy();
    // React 的 onMouseEnter/Leave 由 mouseover/mouseout 驱动(带 relatedTarget)。
    act(() => {
      card.dispatchEvent(
        new MouseEvent('mouseover', {
          bubbles: true,
          relatedTarget: document.body,
        })
      );
    });

    const video = container.querySelector('video') as HTMLVideoElement;
    expect(video).toBeTruthy();
    expect(video.getAttribute('src')).toBe('https://media.example/vid.mp4');
    // 光挂上不算数:必须显式 play(autoPlay 属性会被静默拦掉)。
    expect(playSpy).toHaveBeenCalled();

    act(() => {
      card.dispatchEvent(
        new MouseEvent('mouseout', {
          bubbles: true,
          relatedTarget: document.body,
        })
      );
    });
    expect(container.querySelector('video')).toBeNull();
  });
});
