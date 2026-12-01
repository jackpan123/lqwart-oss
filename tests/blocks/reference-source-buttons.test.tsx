// @vitest-environment happy-dom
/**
 * 参考图区那两个来源钮 —— **逐模型两套**,这份测试就是钉死这一条。
 *
 * (图片面只有 gpt-image-2、视频面只有 seedance-2.0)出的是 `From references` /
 * `From Creations` + `From Brand Kit` 那一套双行钮;其余模型出的是 `Images` /
 * `Characters & Worlds`(图片面)与 `Upload Media` / `Characters`(视频面),单行。
 *
 * 之前栽过一次:把 gpt 那一套当成全模型通用铺了下去,结果 nano/seedream 面既顶掉
 * 了散图直达(卡片层是 aria-hidden + pointer-events:none,`onAdd` 在两段式下点不
 * —— 只断文案的话,把两个钮接到同一个回调上也能过。
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ReferenceField as ImageReferenceField } from '@/shared/blocks/image-suite/fields';
import { ReferenceField as VideoReferenceField } from '@/shared/blocks/video-suite/fields';

/*
 * `@/core/i18n/navigation` 在 vitest 下装不起来(next-intl 的 createNavigation
 * 会去它自己那层 node_modules 里找 `next/navigation`,pnpm 的隔离目录里没有)。
 * 被测的这两个组件根本不渲染 Link —— 替身只为让模块能 import。
 */
vi.mock('@/core/i18n/navigation', () => ({
  Link: (props: Record<string, unknown>) => null,
  redirect: vi.fn(),
  getPathname: vi.fn(),
  usePathname: vi.fn(),
  useRouter: vi.fn(),
}));

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

/**
 * 来源钮层里的按钮主文案(卡片展示层不含 button,取到的就是这两格)。
 * 取「第一个有字的叶子 span」—— 两面的图标包法不同(图片面多一层 shrink-0
 * 壳),按层级数下去会数到图标那一层上。
 */
function sourceButtonLabels(): string[] {
  return [...host.querySelectorAll('button')]
    .map((button) => {
      const title = [...button.querySelectorAll('span')].find(
        (span) => span.children.length === 0 && (span.textContent ?? '').trim()
      );
      return title?.textContent?.trim() ?? '';
    })
    .filter(Boolean);
}

function clickByText(text: string): void {
  const button = [...host.querySelectorAll('button')].find((candidate) =>
    candidate.textContent?.startsWith(text)
  );
  if (!button) throw new Error(`no source button starting with "${text}"`);
  act(() => {
    button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

describe('图片面参考图区的两个来源钮', () => {
  const base = {
    label: 'Add visual references',
    count: 0,
    max: 14,
    maxMb: 20,
  };

  it('不带 Brand Kit 的模型:Images / Characters & Worlds,各自直达自己的页签', () => {
    const onAddFromImages = vi.fn();
    const onAddFromEntities = vi.fn();

    act(() => {
      root.render(
        <ImageReferenceField
          {...base}
          onAdd={vi.fn()}
          onAddFromImages={onAddFromImages}
          onAddFromEntities={onAddFromEntities}
        />
      );
    });

    expect(sourceButtonLabels()).toEqual(['Images', 'Characters & Worlds']);
    expect(host.textContent).not.toContain('Characters and images');

    clickByText('Images');
    expect(onAddFromImages).toHaveBeenCalledTimes(1);
    expect(onAddFromEntities).not.toHaveBeenCalled();

    clickByText('Characters & Worlds');
    expect(onAddFromEntities).toHaveBeenCalledTimes(1);
    expect(onAddFromImages).toHaveBeenCalledTimes(1);
  });

  it('带 Brand Kit 的模型(gpt-image-2):From references / From Brand Kit,双行', () => {
    const onAddFromEntities = vi.fn();
    const onAddFromBrandKit = vi.fn();

    act(() => {
      root.render(
        <ImageReferenceField
          {...base}
          onAdd={vi.fn()}
          onAddFromImages={vi.fn()}
          onAddFromEntities={onAddFromEntities}
          onAddFromBrandKit={onAddFromBrandKit}
        />
      );
    });

    expect(sourceButtonLabels()).toEqual(['From references', 'From Brand Kit']);
    expect(host.textContent).toContain('Characters and images');
    expect(host.textContent).toContain('Rules and visual assets');

    clickByText('From Brand Kit');
    expect(onAddFromBrandKit).toHaveBeenCalledTimes(1);
    expect(onAddFromEntities).not.toHaveBeenCalled();
  });
});

describe('视频面参考图区的两个来源钮', () => {
  const base = {
    title: 'Describe your video',
    label: 'Add visual references',
    hint: 'JPEG/PNG/WEBP, 30 MB max, 300–6000 px per side',
    max: 50,
  };

  it('不带 Brand Kit 的模型(seedance-2.5):Upload Media / Characters', () => {
    act(() => {
      root.render(
        <VideoReferenceField
          {...base}
          onUploadMedia={vi.fn()}
          onCharacters={vi.fn()}
        />
      );
    });

    expect(sourceButtonLabels()).toEqual(['Upload Media', 'Characters']);
  });

  it('带 Brand Kit 的模型(seedance-2.0):From Creations / From Brand Kit', () => {
    const onCharacters = vi.fn();
    const onBrandKit = vi.fn();

    act(() => {
      root.render(
        <VideoReferenceField
          {...base}
          max={15}
          onUploadMedia={vi.fn()}
          onCharacters={onCharacters}
          onBrandKit={onBrandKit}
        />
      );
    });

    expect(sourceButtonLabels()).toEqual(['From Creations', 'From Brand Kit']);
    expect(host.textContent).toContain('Rules and visual assets');

    clickByText('From Brand Kit');
    expect(onBrandKit).toHaveBeenCalledTimes(1);
    expect(onCharacters).not.toHaveBeenCalled();
  });
});
