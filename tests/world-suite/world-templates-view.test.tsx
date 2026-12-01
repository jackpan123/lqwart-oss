// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { TemplatePreset } from '@/shared/blocks/image-suite/template-presets';

vi.mock('next/image', () => ({
  default: ({
    unoptimized,
    fill,
    alt = '',
    ...props
  }: React.ComponentProps<'img'> & { unoptimized?: boolean; fill?: boolean }) => (
    // eslint-disable-next-line @next/next/no-img-element -- isolated DOM contract test
    <img {...props} alt={alt} />
  ),
}));

let observedWidth = 700;
class StubResizeObserver {
  constructor(private readonly callback: ResizeObserverCallback) {}
  observe(target: Element) {
    this.callback(
      [{ target, contentRect: { width: observedWidth } } as unknown as ResizeObserverEntry],
      this as unknown as ResizeObserver
    );
  }
  disconnect() {}
}

const { WorldTemplatesView, worldTemplateColumns } = await import(
  '@/shared/blocks/world-suite/world-templates-view'
);

function world(id: string, name: string): TemplatePreset {
  return {
    id,
    name,
    poster: `https://media.test/templates/v1/world/${id}/cover.webp`,
    posterWidth: 1200,
    posterHeight: 800,
    prompt: `caption ${id}`,
    resourceType: 'world',
    tool: 'create-pano',
    panoUrl: `https://media.test/templates/v1/world/${id}/pano.png`,
    inputImageUrl: `https://media.test/templates/v1/world/${id}/inputImage.png`,
  };
}
const TEMPLATES = [world('a', 'Mountain Lake'), world('b', 'Neon Alley'), world('c', 'Desert Temple')];
const INTRO = {
  title: 'Create World',
  description: 'Build immersive worlds from any idea or image',
  previewVideoUrl: 'https://media.test/templates/v1/intro/create-pano/video.mp4',
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', StubResizeObserver);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

describe('worldTemplateColumns', () => {
  it('列数 = clamp(1, floor((宽+12)/(220+12)), 5)', () => {
    expect(worldTemplateColumns(200)).toBe(1);
    expect(worldTemplateColumns(700)).toBe(3);
    expect(worldTemplateColumns(1100)).toBe(4);
    expect(worldTemplateColumns(1400)).toBe(5);
    expect(worldTemplateColumns(3000)).toBe(5);
  });
});

describe('WorldTemplatesView', () => {
  it('hero 取 intro;每条模板一张卡,标题在下;列数随容器宽', async () => {
    observedWidth = 1400;
    await act(async () =>
      root.render(
        <WorldTemplatesView
          templates={TEMPLATES}
          intro={INTRO}
          onEnter={() => undefined}
          onRecreate={() => undefined}
        />
      )
    );
    expect(container.textContent).toContain('Create World');
    expect(container.textContent).toContain('Build immersive worlds from any idea or image');
    expect(
      container.querySelector<HTMLVideoElement>('video[aria-label="Create World template preview"]')?.getAttribute('src')
    ).toBe(INTRO.previewVideoUrl);
    const cards = container.querySelectorAll('[data-testid="world-template-card"]');
    expect(cards).toHaveLength(3);
    expect(cards[0].textContent).toContain('Mountain Lake');
    expect(
      container.querySelector<HTMLImageElement>('img[src="https://media.test/templates/v1/world/a/cover.webp"]')
    ).not.toBeNull();
    const grid = container.querySelector<HTMLElement>('[data-testid="world-template-grid"]');
    expect(grid?.style.gridTemplateColumns).toBe('repeat(5, minmax(0, 1fr))');
  });

  it('Enter 与 ↻ 各报各的事件;点 ↻ 不触发 Enter', async () => {
    const onEnter = vi.fn();
    const onRecreate = vi.fn();
    await act(async () =>
      root.render(
        <WorldTemplatesView templates={TEMPLATES} intro={INTRO} onEnter={onEnter} onRecreate={onRecreate} />
      )
    );
    const enter = container.querySelectorAll<HTMLButtonElement>('[data-testid="world-template-enter"]');
    const recreate = container.querySelectorAll<HTMLButtonElement>('[data-testid="world-template-recreate"]');
    expect(enter[1].getAttribute('aria-label')).toBe('Enter Neon Alley');
    expect(recreate[1].getAttribute('aria-label')).toBe('Recreate Neon Alley');
    await act(async () => enter[1].click());
    expect(onEnter).toHaveBeenCalledTimes(1);
    expect(onEnter.mock.calls[0][0].id).toBe('b');
    await act(async () => recreate[2].click());
    expect(onRecreate).toHaveBeenCalledTimes(1);
    expect(onRecreate.mock.calls[0][0].id).toBe('c');
    expect(onEnter).toHaveBeenCalledTimes(1);
  });

  it('intro 为 null 时 hero 退回「Create World」无副标无视频;列表为空给文案', async () => {
    await act(async () =>
      root.render(
        <WorldTemplatesView templates={[]} intro={null} onEnter={() => undefined} onRecreate={() => undefined} />
      )
    );
    expect(container.textContent).toContain('Create World');
    expect(container.querySelector('video')).toBeNull();
    expect(container.textContent).toContain('Official worlds are temporarily unavailable.');
    expect(container.querySelector('[data-testid="world-template-card"]')).toBeNull();
  });
});
