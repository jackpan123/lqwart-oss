// @vitest-environment happy-dom
/**
 *    Popular 默认选中,点谁谁选中;选中 = 浅底 #edeef0 + 14/700 #111113,未选中 =
 *    14/500 #edeef0 + 幽灵底悬停淡入;
 *    tab 仍是「Text to Video」);create-image / animate-video 反查到的是基础卡而
 *    不是 Character 区的派生卡;character 那行落我们角色域页认的 `?create=1`;
 * 3. Video / Image / Audio / World = 目录分区 cards 原样;Character 只有 Create
 *    那张 slug 单数、素材键复数,靠目录卡的 key 桥接);
 * 5. 行几何(r20 / md 内距 8·24·8·8 / 72 r12 海报 / 34 圆钮内 16px 域图标 /
 *    文案色)、面板(r24 渐变壳、md:px-6 py-8、两列 24/8 网格);
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TOOL_CATALOG } from '@/config/tools/catalog';
import { toolCardMedia } from '@/shared/blocks/ai-tools/assets';
import {
  HOME_TOOLS_TABS,
  homeToolRows,
  HomeToolsView,
} from '@/shared/blocks/home/home-tools-view';

/*
 * `@/core/i18n/navigation` 在 vitest 下装不起来(next-intl 的 createNavigation
 * 去它自己那层 node_modules 找 `next/navigation`)。替身把 href / target / rel
 * 原样落到 <a> 上 —— 这里要断言链接去向,不能像别处那样返回 null。
 */
vi.mock('@/core/i18n/navigation', () => ({
  Link: ({ href, children, ...rest }: React.ComponentProps<'a'>) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('next/image', () => ({
  // eslint-disable-next-line @next/next/no-img-element -- 测试桩,不走优化管线
  default: ({ src, alt }: { src: string; alt?: string }) => (
    <img src={src} alt={alt ?? ''} />
  ),
}));

const R2_POSTER = (key: string) => toolCardMedia(key)?.poster ?? null;

const POPULAR_EXPECTED: ReadonlyArray<
  [href: string, title: string, key: string, glyph: string]
> = [
  ['/suite/create-video', 'Create Video', 'text-to-video', 'video'],
  ['/suite/animate-video', 'Frame to Video', 'frame-to-video', 'video'],
  ['/suite/create-image', 'Create Image', 'create-image', 'image'],
  ['/suite/edit-image', 'Edit Image', 'edit-image', 'image'],
  ['/suite/smart-shot', 'Smart Shot', 'smart-shot', 'video'],
  [
    '/suite/create-voice-over',
    'Create voice-over',
    'create-voice-over',
    'audio',
  ],
  ['/suite/create-music', 'Create Music', 'create-music', 'music'],
  [
    '/suite/character?create=1',
    'Create Character',
    'create-character',
    'character',
  ],
];

const expectedSectionCards = (section: (typeof TOOL_CATALOG)[number]) =>
  section.key === 'character'
    ? section.cards.filter((card) => card.key === 'create-character')
    : section.cards;

let host: HTMLDivElement;
let root: Root;

const render = (node: React.ReactNode) => {
  act(() => {
    root.render(node);
  });
};

const tabs = () => [
  ...host.querySelectorAll<HTMLButtonElement>('[role="tab"]'),
];

const tabByLabel = (label: string) => {
  const tab = tabs().find((entry) => entry.textContent === label);
  if (!tab) throw new Error(`no tab ${label}`);
  return tab;
};

const clickTab = (label: string) => {
  const tab = tabByLabel(label);
  act(() => tab.click());
};

const rows = () => [
  ...host.querySelectorAll<HTMLAnchorElement>(
    '[role="tabpanel"] a[data-tool-row]'
  ),
];

const slot = (el: Element, name: string) =>
  el.querySelector<HTMLElement>(`[data-slot="${name}"]`);

const slotText = (row: Element, name: string) =>
  slot(row, name)?.textContent ?? null;

const posterSrc = (row: Element) =>
  row
    .querySelector<HTMLImageElement>('[data-slot="poster"] img')
    ?.getAttribute('src') ?? null;

const glyphOf = (row: Element) =>
  slot(row, 'glyph')?.getAttribute('data-glyph') ?? null;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('home tools view · tabs', () => {
  it('tab 词表与顺序照设计稿,Popular 默认选中', () => {
    render(<HomeToolsView />);
    expect(tabs().map((tab) => tab.textContent)).toEqual([
      'Popular',
      'Video',
      'Image',
      'Audio',
      'Character',
      'World',
    ]);
    expect(tabs().map((tab) => tab.getAttribute('aria-selected'))).toEqual([
      'true',
      'false',
      'false',
      'false',
      'false',
      'false',
    ]);
    // 词表常量与 DOM 同源,别处(hero 容器)引它时拿到的也是这份顺序。
    expect(HOME_TOOLS_TABS.map((tab) => tab.label)).toEqual(
      tabs().map((tab) => tab.textContent)
    );
  });

  it('点 tab 切换选中态,面板跟着换', () => {
    render(<HomeToolsView />);
    clickTab('Audio');
    expect(tabByLabel('Audio').getAttribute('aria-selected')).toBe('true');
    expect(tabByLabel('Popular').getAttribute('aria-selected')).toBe('false');
    expect(
      host.querySelector('[role="tabpanel"]')?.getAttribute('data-tab')
    ).toBe('audio');
  });

  it('胶囊 px-4 py-2(=36 高)、字 14;选中浅底 #edeef0 + 700 #111113,未选中 500 #edeef0 + 幽灵底悬停淡入', () => {
    render(<HomeToolsView />);
    const popular = tabByLabel('Popular');
    const video = tabByLabel('Video');
    for (const cls of ['rounded-full', 'px-4', 'py-2']) {
      expect(popular.className, cls).toContain(cls);
    }

    const activeFill = slot(popular, 'tab-fill');
    expect(activeFill?.className).toContain('bg-[#edeef0]');
    expect(activeFill?.className).not.toContain('opacity-0');
    const activeLabel = slot(popular, 'tab-label');
    for (const cls of ['text-[14px]', 'font-bold', 'text-[#111113]']) {
      expect(activeLabel?.className, cls).toContain(cls);
    }

    const idleFill = slot(video, 'tab-fill');
    for (const cls of [
      'opacity-0',
      'group-hover:opacity-100',
      'bg-[rgba(221,234,248,0.08)]',
    ]) {
      expect(idleFill?.className, cls).toContain(cls);
    }
    const idleLabel = slot(video, 'tab-label');
    for (const cls of ['text-[14px]', 'font-medium', 'text-[#edeef0]']) {
      expect(idleLabel?.className, cls).toContain(cls);
    }
    expect(idleLabel?.className).not.toContain('text-[#111113]');
  });
});

describe('home tools view · Popular', () => {
  it('八行顺序照设计稿,每行就是目录里的那张卡(标题 / 描述 / 海报 / 域图标同源)', () => {
    render(<HomeToolsView />);
    const list = rows();
    expect(list.map((row) => row.getAttribute('href'))).toEqual(
      POPULAR_EXPECTED.map(([href]) => href)
    );
    expect(list.map((row) => slotText(row, 'title'))).toEqual(
      POPULAR_EXPECTED.map(([, title]) => title)
    );
    expect(list.map(posterSrc)).toEqual(
      POPULAR_EXPECTED.map(([, , key]) => R2_POSTER(key))
    );
    expect(list.map(glyphOf)).toEqual(
      POPULAR_EXPECTED.map(([, , , glyph]) => glyph)
    );
    // 描述不另写一份:逐行等于目录里同一张卡(按 key 反查)的 description。
    const catalogCards = TOOL_CATALOG.flatMap((section) => section.cards);
    for (const row of list) {
      const key = row.getAttribute('data-tool-row');
      const card = catalogCards.find((entry) => entry.key === key);
      expect(card, `目录里没有 ${key}`).toBeDefined();
      expect(slotText(row, 'description')).toBe(card?.description);
    }
  });

  it('首行标题是设计稿 Popular 列自带的 Create Video;同一张卡在 Video tab 仍叫 Text to Video,其余七行与目录卡同名', () => {
    const [first, ...rest] = homeToolRows('popular');
    expect(first).toMatchObject({
      key: 'text-to-video',
      title: 'Create Video',
      href: '/suite/create-video',
    });
    const catalogCards = TOOL_CATALOG.flatMap((section) => section.cards);
    const titleOf = (key: string) =>
      catalogCards.find((card) => card.key === key)?.title;
    // 只覆盖 Popular 那一行的标题,不改目录卡:Video tab 里同一张卡还是目录名。
    expect(titleOf('text-to-video')).toBe('Text to Video');
    expect(
      homeToolRows('video').find((row) => row.key === 'text-to-video')?.title
    ).toBe('Text to Video');
    expect(rest).toHaveLength(7);
    for (const row of rest) {
      expect(row.title, row.key).toBe(titleOf(row.key));
    }
  });

  it('create-image / animate-video 反查到基础卡,不是 Character 区的派生卡', () => {
    const popular = homeToolRows('popular');
    expect(popular.find((row) => row.href === '/suite/create-image')?.key).toBe(
      'create-image'
    );
    expect(
      popular.find((row) => row.href === '/suite/animate-video')?.key
    ).toBe('frame-to-video');
    expect(popular.map((row) => row.key)).not.toContain('character-image');
    expect(popular.map((row) => row.key)).not.toContain('character-video');
  });
});

describe('home tools view · 分区 tab', () => {
  it('Video / Image / Audio / World = 目录分区 cards 原样;Character 只有 Create Character', () => {
    render(<HomeToolsView />);
    for (const section of TOOL_CATALOG) {
      clickTab(section.label);
      const list = rows();
      const expected = expectedSectionCards(section);
      expect(list, section.key).toHaveLength(expected.length);
      expect(list.map((row) => slotText(row, 'title'))).toEqual(
        expected.map((card) => card.title)
      );
      expect(list.map((row) => slotText(row, 'description'))).toEqual(
        expected.map((card) => card.description)
      );
      if (section.key !== 'character') {
        expect(list.map((row) => row.getAttribute('href'))).toEqual(
          expected.map((card) => card.href)
        );
      }
    }
    clickTab('Character');
    expect(rows().map((row) => row.getAttribute('href'))).toEqual([
      '/suite/character?create=1',
    ]);
  });

  it('圆钮里的域图标按分区取,Create Music 单独一枚音符', () => {
    render(<HomeToolsView />);
    clickTab('Audio');
    const audio = rows();
    expect(audio.map((row) => [slotText(row, 'title'), glyphOf(row)])).toEqual([
      ['Create voice-over', 'audio'],
      ['Create Music', 'music'],
      ['Create Sound Effects', 'audio'],
      ['Voice Clone', 'audio'],
      ['Voice Changer', 'audio'],
    ]);
    clickTab('World');
    expect(new Set(rows().map(glyphOf))).toEqual(new Set(['world']));
    clickTab('Image');
    expect(new Set(rows().map(glyphOf))).toEqual(new Set(['image']));
  });

  it('海报走 mediaKey ?? key:Create Sound Effects → create-sound-effects、Frame to Video → frame-to-video', () => {
    render(<HomeToolsView />);
    const byTitle = (title: string) => {
      const row = rows().find((entry) => slotText(entry, 'title') === title);
      if (!row) throw new Error(`no row ${title}`);
      return row;
    };
    clickTab('Audio');
    expect(posterSrc(byTitle('Create Sound Effects'))).toBe(
      R2_POSTER('create-sound-effects')
    );
    clickTab('Video');
    expect(posterSrc(byTitle('Frame to Video'))).toBe(
      R2_POSTER('frame-to-video')
    );
  });

  it('全部 tab 的海报都来自我们的 R2,不热链设计稿', () => {
    render(<HomeToolsView />);
    let seen = 0;
    for (const entry of HOME_TOOLS_TABS) {
      clickTab(entry.label);
      for (const row of rows()) {
        const src = posterSrc(row);
        expect(
          src,
          `${entry.key} · ${slotText(row, 'title')} 缺海报`
        ).not.toBeNull();
        expect(src).not.toMatch(/^https?:\/\/(?!media\.example\.com)/);
        seen += 1;
      }
    }
    // 8 + 14 + 9 + 5 + 1 + 3
    expect(seen).toBe(
      8 +
        TOOL_CATALOG.reduce(
          (sum, section) => sum + expectedSectionCards(section).length,
          0
        )
    );
  });
});

describe('home tools view · 几何', () => {
  it('行:r20 / md 内距 8·24·8·8 / 悬停高光;海报 72 r12;名 16/700 Bricolage 白;描述 14/400 rgba(214,225,255,.4);圆钮 34 内 16px 图标', () => {
    render(<HomeToolsView />);
    const [row] = rows();
    for (const cls of [
      'rounded-[20px]',
      'py-2.5',
      'md:py-2',
      'md:pr-6',
      'md:pl-2',
      'overflow-clip',
      'hover:shadow-[inset_0px_1px_0px_0px_rgba(214,225,255,0.1)]',
    ]) {
      expect(row.className, cls).toContain(cls);
    }
    const poster = slot(row, 'poster');
    for (const cls of ['size-[72px]', 'rounded-[12px]']) {
      expect(poster?.className, cls).toContain(cls);
    }
    const title = slot(row, 'title');
    for (const cls of [
      'md:text-[16px]',
      'md:font-bold',
      'md:font-display',
      'text-white',
      'truncate',
    ]) {
      expect(title?.className, cls).toContain(cls);
    }
    const description = slot(row, 'description');
    for (const cls of [
      'md:text-[14px]',
      'text-[rgba(214,225,255,0.4)]',
      'truncate',
    ]) {
      expect(description?.className, cls).toContain(cls);
    }
    const glyph = slot(row, 'glyph');
    for (const cls of [
      'md:size-[34px]',
      'rounded-full',
      'bg-[rgba(216,244,246,0.04)]',
    ]) {
      expect(glyph?.className, cls).toContain(cls);
    }
    expect(glyph?.querySelector('svg')?.getAttribute('width')).toBe('16');
    // 整行是一个 <a>,右端圆钮不是嵌套的 <button>。
    expect(row.querySelector('button')).toBeNull();
  });

  it('面板 r24 渐变壳(md:px-6 py-8 gap-8),两列网格列距 24 行距 8', () => {
    render(<HomeToolsView />);
    const panel = host.querySelector('[data-testid="home-tools-panel"]');
    for (const cls of [
      'rounded-[24px]',
      'border-t',
      'max-w-[1800px]',
      'md:px-6',
      'md:py-8',
      'md:gap-8',
      'bg-[linear-gradient(180deg,rgba(214,225,255,0.06)_0%,rgba(214,225,255,0)_75.48%)]',
    ]) {
      expect(panel?.className, cls).toContain(cls);
    }
    const grid = host.querySelector('[role="tabpanel"] > div');
    for (const cls of ['md:grid-cols-2', 'md:gap-x-6', 'md:gap-y-2']) {
      expect(grid?.className, cls).toContain(cls);
    }
  });
});
