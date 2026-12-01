// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { WorldSuiteModels } from '@/shared/blocks/world-suite/data';

vi.mock('@/core/i18n/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
// three.js 贴图球在测试 DOM 里没有 WebGL;弹窗的 pano 步本测试不进。
vi.mock('@/shared/blocks/world-suite/pano-viewer', () => ({
  PanoViewer: () => null,
}));
// 历史选择器自己会拉资产接口;这里只验「选中一张 → 进视角槽」,用桩代替整个弹层。
vi.mock('@/shared/blocks/image-suite/image-history-dialog', () => ({
  ImageHistoryDialog: ({ open, onPick }: { open: boolean; onPick: (src: string) => void }) =>
    open ? (
      <button type="button" data-testid="history-stub" onClick={() => onPick('https://media.test/history/h1.webp')}>
        pick
      </button>
    ) : null,
}));

const { CreateWorldDialog } = await import(
  '@/shared/blocks/world-suite/create-world-dialog'
);

const MODELS: WorldSuiteModels = {
  pano: { slug: 'hunyuan-world-pano', credits: 50 },
  scene: { slug: 'hunyuan-world-3d', credits: 500 },
  shot: { slug: 'seedream-5-pro-edit', credits: 30 },
  shotCast: null,
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({}), { status: 200 }))
  );
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

async function mount(ui: React.ReactElement) {
  await act(async () => root.render(ui));
}

describe('CreateWorldDialog · initial 种子(World 模板 Recreate)', () => {
  it('带原图:打开即落「Create from image」步,预填 caption + 原图,Preview 可按', async () => {
    await mount(
      <CreateWorldDialog
        open
        onOpenChange={() => undefined}
        models={MODELS}
        initial={{
          description: 'A crystal-clear mountain lake at sunset',
          imageUrl: 'https://media.test/templates/v1/world/w-1/inputImage.png',
        }}
      />
    );
    expect(document.body.textContent).toContain('Create from image');
    expect(document.body.textContent).not.toContain('Describe your world');
    const img = document.body.querySelector<HTMLImageElement>(
      'img[src="https://media.test/templates/v1/world/w-1/inputImage.png"]'
    );
    expect(img).not.toBeNull();
    const caption = document.body.querySelector<HTMLElement>(
      '[data-testid="world-image-caption"]'
    );
    expect(caption?.textContent).toBe('A crystal-clear mountain lake at sunset');
    const preview = document.body.querySelector<HTMLButtonElement>(
      '[data-testid="world-preview-pano"]'
    );
    expect(preview?.disabled).toBe(false);
  });

  it('不带原图:仍进 image 步(拼贴空态)、种子 caption 补图后显形,没图 Preview 不可按', async () => {
    await mount(
      <CreateWorldDialog
        open
        onOpenChange={() => undefined}
        models={MODELS}
        initial={{ description: 'Only words' }}
      />
    );
    expect(document.body.textContent).toContain('Create from image');
    /*
     * 2026-09-01 就地改对:批④ 弹窗返工后 0 张是拼贴插画空态(装饰 <img>
     * 恒在,「无任何 img」断言被证伪),且描述框只在**恰好 1 张图**时渲染
     */
    expect(
      document.body.querySelector('[data-testid="world-image-empty"]')
    ).not.toBeNull();
    expect(
      document.body.querySelector('[data-testid="world-image-caption"]')
    ).toBeNull();
    expect(
      document.body.querySelector<HTMLButtonElement>(
        '[data-testid="world-preview-pano"]'
      )?.disabled
    ).toBe(true);
    // 种子 caption 仍在状态里:从历史补一张图,原文随描述框一起显形。
    await act(async () => {
      document.body
        .querySelector<HTMLButtonElement>('[data-testid="world-image-history"]')!
        .click();
    });
    await act(async () => {
      document.body
        .querySelector<HTMLButtonElement>('[data-testid="history-stub"]')!
        .click();
    });
    expect(
      document.body.querySelector<HTMLElement>(
        '[data-testid="world-image-caption"]'
      )?.textContent
    ).toBe('Only words');
    expect(
      document.body.querySelector<HTMLButtonElement>(
        '[data-testid="world-preview-pano"]'
      )?.disabled
    ).toBe(false);
  });

  it('没有 initial:照旧停在 chooser 两路径卡', async () => {
    await mount(
      <CreateWorldDialog open onOpenChange={() => undefined} models={MODELS} />
    );
    expect(
      document.body.querySelector('[data-testid="world-create-path-image"]')
    ).not.toBeNull();
    expect(
      document.body.querySelector('[data-testid="world-create-path-describe"]')
    ).not.toBeNull();
    expect(
      document.body.querySelector('[data-testid="world-image-caption"]')
    ).toBeNull();
  });

  it('手动走 Create from image:0 张拼贴空态,补一张图后 caption 框出现且为空', async () => {
    await mount(
      <CreateWorldDialog open onOpenChange={() => undefined} models={MODELS} />
    );
    await act(async () => {
      document.body
        .querySelector<HTMLButtonElement>('[data-testid="world-create-path-image"]')!
        .click();
    });
    // 0 张时不该存在 —— 旧断言「进步即有空 caption」被批④ 返工证伪。
    expect(
      document.body.querySelector('[data-testid="world-image-empty"]')
    ).not.toBeNull();
    expect(
      document.body.querySelector('[data-testid="world-image-caption"]')
    ).toBeNull();
    await act(async () => {
      document.body
        .querySelector<HTMLButtonElement>('[data-testid="world-image-history"]')!
        .click();
    });
    await act(async () => {
      document.body
        .querySelector<HTMLButtonElement>('[data-testid="history-stub"]')!
        .click();
    });
    expect(
      document.body.querySelector<HTMLElement>(
        '[data-testid="world-image-caption"]'
      )?.textContent
    ).toBe('');
  });

  it('image 步:主图 + 右侧「Add views (up to 3)」;History 选第二张进四格视角栅格;移除主图后视角图顶上(images 是一条数组)', async () => {
    await mount(
      <CreateWorldDialog
        open
        onOpenChange={() => undefined}
        models={MODELS}
        initial={{ description: 'A lake', imageUrl: 'https://media.test/w/inputImage.png' }}
      />
    );
    /*
     * 2026-09-01 就地改对:批④ 返工后 world-main-image 是包装 div(真 <img>
     * 在 FilledImageCell 里,alt="Uploaded image"),且 ≥2 张不再是「主图+
     * 侧缩略」而是 Front/Right/Back/Left 四格栅格(world-view-grid)——
     * world-view-thumb / world-main-remove 两个旧 testid 已不存在。
     */
    const mainImg = () =>
      document.body.querySelector(
        '[data-testid="world-main-image"] img[alt="Uploaded image"]'
      );
    expect(mainImg()?.getAttribute('src')).toBe('https://media.test/w/inputImage.png');
    expect(document.body.textContent).toContain('Add views (up to 3)');
    expect(document.body.textContent).toContain('Optional');
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-testid="world-views-history"]')!.click();
    });
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-testid="history-stub"]')!.click();
    });
    const grid = document.body.querySelector('[data-testid="world-view-grid"]');
    expect(grid).not.toBeNull();
    const gridImgs = grid!.querySelectorAll('img[alt="Uploaded image"]');
    expect(gridImgs).toHaveLength(2);
    expect(gridImgs[0].getAttribute('src')).toBe('https://media.test/w/inputImage.png');
    expect(gridImgs[1].getAttribute('src')).toBe('https://media.test/history/h1.webp');
    // 移除第一张 → 数组左移只剩 h1,回到单图分支:h1 顶上成主图。
    await act(async () => {
      grid!.querySelector<HTMLButtonElement>('[aria-label="Remove image"]')!.click();
    });
    expect(mainImg()?.getAttribute('src')).toBe('https://media.test/history/h1.webp');
    expect(document.body.querySelector('[data-testid="world-view-grid"]')).toBeNull();
  });

  it('Recreate 种子带 name:Preview 提交后 pano 步标题用模板名,不用 caption 前几词', async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString();
        calls.push(url);
        if (url.includes('/api/forms/creations/')) {
          return new Response(JSON.stringify({ success: true, data: { jobId: 'job-1', state: 'ACCEPTED' } }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({}), { status: 200 });
      })
    );
    await mount(
      <CreateWorldDialog
        open
        onOpenChange={() => undefined}
        models={MODELS}
        initial={{ name: 'Grand Pastel Hotel Lobby', description: 'The scene is a grand hotel lobby…', imageUrl: 'https://media.test/w/inputImage.png' }}
      />
    );
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-testid="world-preview-pano"]')!.click();
    });
    expect(calls.some((u) => u.includes('/api/forms/creations/create-pano'))).toBe(true);
    const dialog = document.body.querySelector('[data-testid="world-create-dialog"]');
    expect(dialog?.querySelector('h2')?.textContent).toBe('Grand Pastel Hotel Lobby');
    expect(dialog?.textContent).toContain('Generating your 360° panorama');
  });

  it('无 name 的种子:pano 步标题退回 caption 前几词(worldNameFromPrompt)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/api/forms/creations/')) {
          return new Response(JSON.stringify({ success: true, data: { jobId: 'job-2', state: 'ACCEPTED' } }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({}), { status: 200 });
      })
    );
    await mount(
      <CreateWorldDialog open onOpenChange={() => undefined} models={MODELS} initial={{ description: 'misty pine forest at dawn', imageUrl: 'https://media.test/w/i.png' }} />
    );
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-testid="world-preview-pano"]')!.click();
    });
    expect(document.body.querySelector('[data-testid="world-create-dialog"] h2')?.textContent).toBe('Misty Pine Forest at Dawn');
  });

  it('空白 name 的种子:同样退回 worldNameFromPrompt', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/api/forms/creations/')) {
          return new Response(JSON.stringify({ success: true, data: { jobId: 'job-3', state: 'ACCEPTED' } }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({}), { status: 200 });
      })
    );
    await mount(
      <CreateWorldDialog open onOpenChange={() => undefined} models={MODELS} initial={{ name: '   ', description: 'misty pine forest at dawn', imageUrl: 'https://media.test/w/i.png' }} />
    );
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-testid="world-preview-pano"]')!.click();
    });
    expect(document.body.querySelector('[data-testid="world-create-dialog"] h2')?.textContent).toBe('Misty Pine Forest at Dawn');
  });
});
