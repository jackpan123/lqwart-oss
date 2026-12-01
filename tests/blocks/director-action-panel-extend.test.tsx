// @vitest-environment happy-dom
/**
 * 导演编辑器逐镜 Extend(LQW-196):grok-extend-video 自 0106 起按输出秒计价(107 / 秒)。
 * 价签 = 每秒价 × Extend by 秒数(改前没传秒数,按秒后会按 30 秒兜底报高);提交体 duration
 * 与价签同一个值 —— 面上价 = 冻结 = 实扣。按单计价的旧形状(0106 回滚)仍回全价。
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  DirectorActionPanel,
  type DirectorGenerationCatalog,
} from '@/shared/blocks/director/director-action-panel';
import type { DirectorSubmitRequest } from '@/shared/blocks/director/use-director-generation';
import type { DirectorShot } from '@/shared/contracts/director';

vi.mock('@/shared/lib/video-duration', () => ({
  sniffVideoMeta: vi.fn(async () => null),
}));

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const VIDEO_URL = 'https://media.example.com/uploads/media/shot.mp4';
const PER_SECOND = 107;

function catalogWith(
  extend: DirectorGenerationCatalog['tools']['extend']
): DirectorGenerationCatalog {
  return { t2v: [], i2v: [], tools: { extend } };
}

const PER_SECOND_CATALOG = catalogWith({
  slug: 'grok-extend-video',
  name: 'Grok Imagine Extend',
  credits: PER_SECOND,
  unit: 'second',
});

const SHOT: DirectorShot = {
  id: 'shot-1',
  sceneId: 'scene-1',
  order: 'a0',
  title: null,
  activeVersionId: 'v1',
  versions: [
    {
      id: 'v1',
      shotId: 'shot-1',
      type: 'video',
      source: 'uploaded',
      resourceUrl: VIDEO_URL,
      resourceThumbnailUrl: null,
      resourceMetadata: { duration: 5 },
      createdAt: 0,
    },
  ],
};

let host: HTMLDivElement;
let root: Root;
let submitted: DirectorSubmitRequest[];

async function render(catalog: DirectorGenerationCatalog) {
  await act(async () => {
    root.render(
      <DirectorActionPanel
        action="extend"
        shot={SHOT}
        shotLabel="1.1"
        sceneDescription=""
        catalog={catalog}
        onSubmit={async (req) => {
          submitted.push(req);
          return { ok: false, message: 'captured' };
        }}
        onClose={() => {}}
      />
    );
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function submitButton(): HTMLButtonElement {
  const btn = [...host.querySelectorAll('button')].find((b) =>
    b.textContent?.includes('✦')
  );
  if (!btn) throw new Error('submit button not found');
  return btn as HTMLButtonElement;
}

async function slideTo(seconds: number) {
  const slider = host.querySelector('input[type="range"]') as HTMLInputElement;
  if (!slider) throw new Error('extend slider not found');
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value'
    )?.set;
    setter?.call(slider, String(seconds));
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    slider.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  submitted = [];
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

describe('Director Extend 按秒(LQW-196)', () => {
  it('默认 Extend by 6s → 价签 107 × 6(不再按 30 秒兜底)', async () => {
    await render(PER_SECOND_CATALOG);
    expect(host.textContent).toContain('Extend by — 6s');
    expect(submitButton().textContent).toBe(
      `✦ ${PER_SECOND * 6} · Extend Video`
    );
  });

  it('滑到 2 / 10 → 价签 107 × 2 / 107 × 10;提交体 duration 与价签同一个秒数', async () => {
    await render(PER_SECOND_CATALOG);
    await slideTo(10);
    expect(host.textContent).toContain('Extend by — 10s');
    expect(submitButton().textContent).toBe(
      `✦ ${PER_SECOND * 10} · Extend Video`
    );
    await slideTo(2);
    expect(submitButton().textContent).toBe(
      `✦ ${PER_SECOND * 2} · Extend Video`
    );
    await act(async () => {
      submitButton().click();
    });
    expect(submitted).toEqual([
      {
        tool: 'extend-video',
        modelSlug: 'grok-extend-video',
        modelName: 'Grok Imagine Extend',
        shotId: 'shot-1',
        input: { prompt: '', videoUrl: VIDEO_URL, duration: 2 },
      },
    ]);
  });

  it('按单计价(0106 回滚后的形状)仍回全价,不乘秒数', async () => {
    await render(
      catalogWith({
        slug: 'grok-extend-video',
        name: 'Grok Imagine Extend',
        credits: 708,
        unit: 'job',
      })
    );
    await slideTo(10);
    expect(submitButton().textContent).toBe('✦ 708 · Extend Video');
  });
});
