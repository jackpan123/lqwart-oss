// @vitest-environment jsdom
/*
 * All providers / All features / Search 工具条 + 行(厂商标 + 名 + 徽章 + 描述
 * + 芯片);小池面 = 标题 + 纯行;面板身后盖一层遮罩,点遮罩 / × 都关。
 */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ModelSelector } from '@/shared/blocks/image-suite/model-selector';
import type { SelectorEntry } from '@/shared/blocks/image-suite/model-selector-entries';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function entry(
  over: Partial<SelectorEntry> & Pick<SelectorEntry, 'slug' | 'name'>
): SelectorEntry {
  return {
    description: '',
    provider: '',
    flags: [],
    features: [],
    chips: [],
    recommended: false,
    ...over,
  };
}

const media = (name: string) =>
  ({ src: `https://media.example/${name}.mp4`, mediaType: 'video' }) as const;

const ENTRIES: SelectorEntry[] = [
  entry({
    slug: 'seedance-2.5',
    name: 'Seedance 2.5',
    description: 'Multi-shot video with sound',
    vendor: 'Seedance',
    flags: ['New'],
    features: ['Reference', 'Start/End', 'Audio'],
    chips: [
      { label: 'Reference', icon: 'gallery' },
      { label: 'Start/End', icon: 'gallery' },
      { label: 'Audio', icon: 'voice' },
      { label: '480-720p' },
      { label: '4-30s' },
    ],
    recommended: true,
    recommendedMedia: media('seedance-2-5'),
  }),
  entry({
    slug: 'minimax-h3',
    name: 'MiniMax H3',
    description: '2K cinematic video with native audio',
    vendor: 'Minimax',
    flags: ['New'],
    features: ['Reference', 'Start/End', 'Audio'],
    chips: [
      { label: 'Reference', icon: 'gallery' },
      { label: 'Start/End', icon: 'gallery' },
      { label: 'Audio', icon: 'voice' },
      { label: '768p-2K' },
      { label: '5-15s' },
    ],
    recommended: true,
    recommendedMedia: media('minimax-h3'),
  }),
  entry({
    slug: 'seedance-2.0',
    name: 'Seedance 2.0',
    description: 'Multi-shot video with sound',
    vendor: 'Seedance',
    features: ['Reference', 'Start/End', 'Audio'],
    chips: [
      { label: 'Reference', icon: 'gallery' },
      { label: 'Start/End', icon: 'gallery' },
      { label: 'Audio', icon: 'voice' },
      { label: '480p-4K' },
      { label: '4-15s' },
    ],
    recommended: true,
    recommendedMedia: media('seedance-2'),
  }),
  entry({
    slug: 'kling-3-omni-video',
    name: 'Kling 3.0 Omni',
    description: 'Enhanced multimodal references',
    vendor: 'Kling',
    features: ['Reference', 'Multi-shots', 'Audio'],
    chips: [
      { label: 'Reference', icon: 'gallery' },
      { label: 'Multi-shots', icon: 'video' },
      { label: 'Audio', icon: 'voice' },
      { label: '3-15s' },
    ],
  }),
  entry({
    slug: 'veo-3.1',
    name: 'Veo 3.1',
    description: 'High fidelity videos with audio & 4K',
    vendor: 'Google',
    features: ['Reference', 'Start/End', 'Audio', '4K'],
    chips: [
      { label: 'Reference', icon: 'gallery' },
      { label: 'Start/End', icon: 'gallery' },
      { label: 'Audio', icon: 'voice' },
      { label: '4K', icon: 'aoto' },
      { label: '720p-4K' },
      { label: '4-8s' },
    ],
  }),
];

const MENUS = {
  providers: ['All providers', 'Kling', 'Google', 'Seedance', 'Minimax'],
  features: ['All features', 'Reference', 'Start/End', 'Multi-shots', 'Audio', '4K'],
};

function renderPanel(
  over: Partial<Parameters<typeof ModelSelector>[0]> = {}
) {
  const onClose = vi.fn();
  const onSelect = vi.fn();
  const utils = render(
    <ModelSelector
      open
      title="Model"
      mode="full"
      entries={ENTRIES}
      selected={['kling-3-omni-video']}
      menus={MENUS}
      onClose={onClose}
      onSelect={onSelect}
      {...over}
    />
  );
  return { ...utils, onClose, onSelect };
}

const rowNames = () =>
  screen.getAllByTestId('model-row').map((row) => row.getAttribute('data-slug'));
const row = (slug: string) => {
  const found = screen
    .getAllByTestId('model-row')
    .find((node) => node.getAttribute('data-slug') === slug);
  if (!found) throw new Error(`row ${slug} not rendered`);
  return found;
};

describe('ModelSelector (full mode)', () => {
  it('renders the reference-site skeleton: title, recommended cards with arrow, toolbar, rows', () => {
    renderPanel();
    expect(screen.getByRole('dialog', { name: 'Model' })).toBeTruthy();
    expect(screen.getByText('Recommended')).toBeTruthy();
    const strip = screen.getByTestId('recommended-strip');
    const videos = strip.querySelectorAll('video');
    expect([...videos].map((video) => video.getAttribute('src'))).toEqual([
      'https://media.example/seedance-2-5.mp4',
      'https://media.example/minimax-h3.mp4',
      'https://media.example/seedance-2.mp4',
    ]);
    expect(screen.getByRole('button', { name: 'Scroll right' })).toBeTruthy();

    expect(screen.getByText('All models')).toBeTruthy();
    expect(screen.getByRole('button', { name: /All providers/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /All features/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Search' })).toBeTruthy();

    expect(rowNames()).toEqual([
      'seedance-2.5',
      'minimax-h3',
      'seedance-2.0',
      'kling-3-omni-video',
      'veo-3.1',
    ]);
  });

  it('renders flags, description and chips per row — icon chips carry an svg, plain ones do not', () => {
    renderPanel();
    const seedance = row('seedance-2.5');
    expect(within(seedance).getByText('New')).toBeTruthy();
    expect(
      within(seedance).getByText('Multi-shot video with sound')
    ).toBeTruthy();
    const chips = [...seedance.querySelectorAll('[data-chip]')];
    expect(chips.map((chip) => chip.textContent?.trim())).toEqual([
      'Reference',
      'Start/End',
      'Audio',
      '480-720p',
      '4-30s',
    ]);
    expect(chips.map((chip) => Boolean(chip.querySelector('svg')))).toEqual([
      true,
      true,
      true,
      false,
      false,
    ]);
    const kling = row('kling-3-omni-video');
    expect(kling.querySelector('[data-chip][data-icon="video"] svg')).toBeTruthy();
    const veo = row('veo-3.1');
    expect(veo.querySelector('[data-chip][data-icon="aoto"] svg')).toBeTruthy();
  });

  it('marks the selected row and reports the clicked slug', () => {
    const { onSelect } = renderPanel();
    expect(
      row('kling-3-omni-video').getAttribute('aria-pressed')
    ).toBe('true');
    fireEvent.click(row('veo-3.1'));
    expect(onSelect).toHaveBeenCalledWith('veo-3.1');
  });

  it('filters by vendor through the All providers menu', () => {
    renderPanel();
    fireEvent.click(screen.getByRole('button', { name: /All providers/ }));
    const menu = screen.getByRole('menu', { name: 'All providers' });
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent?.trim())
    ).toEqual(MENUS.providers);
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Kling' }));
    expect(rowNames()).toEqual(['kling-3-omni-video']);
    // 筛选 chip 的文案换成了选中的厂商(精确名 `Kling`;行按钮的名字更长,不会撞)。
    expect(screen.getByRole('button', { name: 'Kling' })).toBeTruthy();
  });

  it('filters by feature through the All features menu', () => {
    renderPanel();
    fireEvent.click(screen.getByRole('button', { name: /All features/ }));
    const menu = screen.getByRole('menu', { name: 'All features' });
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Multi-shots' }));
    expect(rowNames()).toEqual(['kling-3-omni-video']);
  });

  it('searches name and description, and says so when nothing matches', () => {
    renderPanel();
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    const search = screen.getByLabelText('Search models');
    fireEvent.change(search, { target: { value: 'fidelity' } });
    expect(rowNames()).toEqual(['veo-3.1']);
    fireEvent.change(search, { target: { value: 'zzzz' } });
    expect(screen.queryAllByTestId('model-row')).toHaveLength(0);
    expect(screen.getByText('No model matches that search.')).toBeTruthy();
  });

  it('scrolls the recommended strip one card to the right on the arrow', () => {
    renderPanel();
    const strip = screen.getByTestId('recommended-strip');
    const scrollBy = vi.fn();
    Object.defineProperty(strip, 'scrollBy', { value: scrollBy, configurable: true });
    fireEvent.click(screen.getByRole('button', { name: 'Scroll right' }));
    expect(scrollBy).toHaveBeenCalledWith(expect.objectContaining({ left: 310 }));
  });

  it('plays a postered card video on card hover and pauses on leave (the shade layer sits above the <video>)', () => {
    const postered = ENTRIES.map((item, index) =>
      index === 0 && item.recommendedMedia
        ? {
            ...item,
            recommendedMedia: {
              ...item.recommendedMedia,
              poster: 'https://media.example/seedance-2-5.webp',
            },
          }
        : item
    );
    renderPanel({ entries: postered });
    const strip = screen.getByTestId('recommended-strip');
    const cards = within(strip).getAllByRole('button');
    const video = cards[0].querySelector('video') as HTMLVideoElement;
    expect(video.getAttribute('poster')).toBe('https://media.example/seedance-2-5.webp');
    // 有海报的卡不自动播、只探元数据;没海报的(第二张)沿用自动播。
    expect(video.hasAttribute('autoplay')).toBe(false);
    expect(video.getAttribute('preload')).toBe('metadata');
    expect((cards[1].querySelector('video') as HTMLVideoElement).hasAttribute('autoplay')).toBe(true);

    const play = vi.fn(async () => {});
    const pause = vi.fn();
    Object.defineProperty(video, 'play', { value: play, configurable: true });
    Object.defineProperty(video, 'pause', { value: pause, configurable: true });
    // 指针落在标题 / 遮罩上(它们盖在 <video> 上面),也要起播 —— 所以挂在卡上。
    fireEvent.mouseEnter(cards[0]);
    expect(play).toHaveBeenCalledTimes(1);
    fireEvent.mouseLeave(cards[0]);
    expect(pause).toHaveBeenCalledTimes(1);
  });

  it('closes from the overlay and from the × button', () => {
    const { onClose, container } = renderPanel();
    const overlay = container.querySelector('.oa-model-overlay');
    expect(overlay).toBeTruthy();
    fireEvent.click(overlay as Element);
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('closes on Escape like the reference-site dialog', () => {
    const { onClose } = renderPanel();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('renders nothing while closed', () => {
    renderPanel({ open: false });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('ModelSelector (simple mode)', () => {
  it('keeps only the title and plain rows — no recommended strip, toolbar, or chips', () => {
    renderPanel({ mode: 'simple', menus: undefined });
    expect(screen.getByRole('dialog', { name: 'Model' })).toBeTruthy();
    expect(screen.queryByText('Recommended')).toBeNull();
    expect(screen.queryByRole('button', { name: /All providers/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Search' })).toBeNull();
    expect(rowNames()).toHaveLength(5);
    expect(document.querySelectorAll('[data-chip]')).toHaveLength(0);
    expect(within(row('seedance-2.5')).getByText('New')).toBeTruthy();
  });
});

describe('ModelSelector mobile modal', () => {
  it('selects the same model catalog without mounting desktop recommendations or chips', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    const { onSelect } = renderPanel();
    expect(screen.getByRole('dialog', { name: 'Model' })).toBeTruthy();
    expect(screen.queryByTestId('recommended-strip')).toBeNull();
    expect(document.querySelectorAll('[data-chip]')).toHaveLength(0);
    expect(rowNames()).toHaveLength(5);
    fireEvent.click(row('seedance-2.0'));
    expect(onSelect).toHaveBeenCalledWith('seedance-2.0');
  });

  it('Escape closes a filter first, then closes the mobile dialog once', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    const { onClose } = renderPanel();
    fireEvent.click(screen.getByRole('button', { name: 'All providers' }));
    expect(document.querySelector('.oa-filter-menu')).not.toBeNull();
    fireEvent.keyDown(screen.getByRole('button', { name: 'All providers' }), { key: 'Escape' });
    expect(document.querySelector('.oa-filter-menu')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
  });
});
