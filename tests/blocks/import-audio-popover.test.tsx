// @vitest-environment happy-dom

import { act } from 'react';
import { NextIntlClientProvider } from 'next-intl';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import messages from '@/config/locale/messages/en/pages/director-studio.json';
import type { AssetLibraryItem } from '@/shared/contracts/asset-library';

const audio = (over: Partial<AssetLibraryItem>): AssetLibraryItem => ({
  id: 'a1',
  createdAt: 1_757_000_000_000,
  groupKey: '2026-09',
  kind: 'audio',
  contentType: 'audio/mpeg',
  url: 'https://media.example.com/a1.mp3',
  thumbUrl: null,
  width: null,
  height: null,
  durationMs: 6_000,
  resolutionLabel: null,
  prompt: null,
  title: 'Hi, I am your voice',
  modelSlug: null,
  toolSlug: 'create-voice-over',
  favorite: false,
  labelIds: [],
  folderId: null,
  jobId: null,
  source: 'kernel',
  ...over,
});

let items: AssetLibraryItem[] = [];

vi.mock('@/shared/hooks/use-asset-library', () => ({
  useAssetLibrary: () => ({
    items,
    skeleton: false,
    loading: false,
    refreshing: false,
    loadingMore: false,
    error: null,
    unauthenticated: false,
    hasMore: false,
    canLoadMore: false,
    filterKey: 'audio',
    loadMore: async () => [],
    loadUntil: async () => [],
    refresh: async () => {},
    mutations: {},
  }),
}));
vi.mock('next/image', () => ({
  // eslint-disable-next-line @next/next/no-img-element -- 测试桩,不走优化管线
  default: ({ src }: { src: string }) => <img src={src} alt="" />,
}));

const { ImportAudioPopover } = await import(
  '@/shared/blocks/director/import-audio-popover'
);
const { SUITE_WORKBENCH_MEDIA } = await import('@/shared/blocks/home/assets');

let host: HTMLDivElement;
let root: Root;
const anchorRef = { current: null as HTMLElement | null };

const render = () => {
  act(() => {
    root.render(
      <NextIntlClientProvider
        locale="en"
        messages={{ pages: { 'director-studio': messages } }}
      >
        <ImportAudioPopover
          open
          onClose={() => {}}
          onConfirm={() => {}}
          anchorRef={anchorRef}
          max={10}
        />
      </NextIntlClientProvider>
    );
  });
};

const cards = () =>
  [
    ...host.querySelectorAll<HTMLElement>(
      '[data-testid="director-import-audio-item"]'
    ),
  ].map((btn) => {
    // 点选钮自己也带 `cursor-pointer`,closest 会命中它本身;卡根 = 最近的
    // `flex flex-col gap-[4px]` 的父层(层树见组件里那段注)。
    const card = btn.closest<HTMLElement>('.gap-\\[4px\\]')?.parentElement;
    if (!card) throw new Error('card wrapper missing');
    return { btn, card };
  });

const click = (el: HTMLElement) => {
  act(() => {
    el.click();
  });
};

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  items = [
    audio({ id: 'a1', title: 'Hi, I am your voice', durationMs: 6_000 }),
    audio({
      id: 'a2',
      title: null,
      prompt: 'gentle acoustic guitar',
      durationMs: 31_400,
    }),
    audio({ id: 'a3', title: 'Long take', durationMs: 754_000 }),
  ];
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('import audio popover · 音频卡形态', () => {
  it('每张卡:共用封面图 + 两行标题带 + 时长胶囊 + 试听钮 + 装饰勾选框', () => {
    render();
    const all = cards();
    expect(all).toHaveLength(3);
    const { card } = all[0];

    const img = card.querySelector('img');
    expect(img?.getAttribute('src')).toBe(
      SUITE_WORKBENCH_MEDIA.audioCardBackground
    );

    const title = card.querySelector('p');
    expect(title?.textContent).toBe('Hi, I am your voice');
    for (const cls of [
      'line-clamp-2',
      'text-[12px]',
      'leading-4',
      'font-medium',
      'tracking-[0.05px]',
    ]) {
      expect(title?.className, cls).toContain(cls);
    }
    expect(title?.parentElement?.className).toContain('bottom-[36px]');
    expect(title?.parentElement?.className).toContain('px-3');

    const play = card.querySelector<HTMLElement>(
      '[data-testid="director-import-audio-preview"]'
    );
    expect(play?.getAttribute('aria-label')).toBe(
      'Play audio: Hi, I am your voice'
    );
    for (const cls of [
      'h-8',
      'w-8',
      'rounded-[8px]',
      'opacity-0',
      'group-hover/media:opacity-100',
      'focus-visible:opacity-100',
      'right-2',
      'bottom-2',
    ]) {
      expect(play?.className, cls).toContain(cls);
    }

    // 勾选框:装饰件、18px、r6、border-2,静止态 white/60 + white/15。
    const box = card.querySelector<HTMLElement>('.size-\\[18px\\]');
    expect(box?.getAttribute('aria-hidden')).toBe('true');
    for (const cls of [
      'rounded-[6px]',
      'border-2',
      'border-white/60',
      'bg-white/15',
      'backdrop-blur-[6px]',
    ]) {
      expect(box?.className, cls).toContain(cls);
    }
    expect(box?.parentElement?.className).toContain('top-[6px]');
    expect(box?.parentElement?.className).toContain('left-[6px]');
    // 旧形态的痕迹一个都不许留:居中音符、渐变名字条、右上圆钮。
    expect(card.querySelector('.bg-gradient-to-t')).toBeNull();
    expect(card.querySelector('.rounded-full.bg-black\\/55')).toBeNull();
  });

  it('时长 `mm:ss` 分秒各两位;没时长就不画胶囊;名字退回提示词', () => {
    render();
    const all = cards();
    const chip = (i: number) =>
      all[i].card.querySelector<HTMLElement>('.rounded-full');
    expect(chip(0)?.textContent).toBe('00:06');
    expect(chip(1)?.textContent).toBe('00:31');
    expect(chip(2)?.textContent).toBe('12:34');
    for (const cls of [
      'bottom-2',
      'left-2',
      'bg-black/30',
      'px-1.5',
      'py-0.5',
      'text-[11px]',
      'gap-[3px]',
      'backdrop-blur-[6px]',
    ]) {
      expect(chip(0)?.className, cls).toContain(cls);
    }
    expect(chip(0)?.querySelector('svg')).not.toBeNull();
    expect(all[1].card.querySelector('p')?.textContent).toBe(
      'gentle acoustic guitar'
    );

    items = [audio({ id: 'a9', durationMs: null })];
    render();
    expect(cards()[0].card.querySelector('.rounded-full')).toBeNull();
  });

  it('点整格选中:勾选框变品红 + 出 12px 勾,选中环是 ring-inset;再点取消', () => {
    render();
    const { btn, card } = cards()[0];
    const ring = () => card.querySelector<HTMLElement>('.transition-shadow');
    expect(ring()?.className).toContain('ring-0');
    expect(btn.getAttribute('aria-pressed')).toBe('false');

    click(btn);
    expect(btn.getAttribute('aria-pressed')).toBe('true');
    expect(btn.getAttribute('aria-label')).toBe('Deselect Hi, I am your voice');
    const box = card.querySelector<HTMLElement>('.size-\\[18px\\]');
    expect(box?.className).toContain('bg-[#fb23c2]');
    expect(box?.className).toContain('border-[#fb23c2]');
    const check = box?.querySelector('svg');
    expect(check?.getAttribute('width')).toBe('12');
    expect(check?.querySelector('path')?.getAttribute('d')).toBe(
      'M2 6L5 9L10 3'
    );
    expect(ring()?.className).toContain('ring-2');
    expect(ring()?.className).toContain('ring-inset');
    expect(host.textContent).toContain('1 selected');

    click(btn);
    expect(btn.getAttribute('aria-pressed')).toBe('false');
    expect(box?.querySelector('svg')).toBeNull();
    expect(ring()?.className).toContain('ring-0');
    expect(host.textContent).toContain('0 selected');
  });
});
