// @vitest-environment happy-dom
/**
 * 导演编辑器逐镜 Upscale(LQW-45):钉 Upscale 池的 BytePlus vCube 主条(与
 * /suite/video-upscale 裸路由同一条)。
 *   - 面板不再有 FlashVSR 的 `Upscale factor` 与质量档两排;三排选项 = vCube 字段表
 *     (Resolution 1080p HD / 1440p 2K / 4K、Frame Rate 30fps / 60fps、Mode Standard / Pro);
 *   - 价签 = 所选「分辨率 × 帧率」档每秒积分 × ceil(镜头秒数)(Pro 用影子条那套价);
 *     秒数未知按 60 s 上限计价、提交体不带 duration;超过 60 s 的镜头灰钮;
 *   - 提交体:tool video-upscale、Pro 打影子条、resolution / duration / toolParams
 *     (frameRate + videoMode),不含 upscaleFactor / outputQuality。不点真提交。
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

const VCUBE = {
  slug: 'byteplus-vcube',
  name: 'BytePlus vCube',
  credits: 89,
  unit: 'second',
  creditsByVariant: {
    '1080p@30fps': 18,
    '1080p@60fps': 36,
    '2k@30fps': 36,
    '2k@60fps': 54,
    '4k@30fps': 54,
    '4k@60fps': 89,
  },
  pro: {
    slug: 'byteplus-vcube-pro',
    credits: 849,
    unit: 'second',
    creditsByVariant: {
      '1080p@30fps': 107,
      '1080p@60fps': 213,
      '2k@30fps': 213,
      '2k@60fps': 425,
      '4k@30fps': 425,
      '4k@60fps': 849,
    },
  },
};

const catalogWith = (
  upscale: DirectorGenerationCatalog['tools']['upscale']
): DirectorGenerationCatalog => ({ t2v: [], i2v: [], tools: { upscale } });

function shotWith(duration?: number): DirectorShot {
  return {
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
        resourceMetadata: duration != null ? { duration } : null,
        createdAt: 0,
      },
    ],
  };
}

let host: HTMLDivElement;
let root: Root;
let submitted: DirectorSubmitRequest[];

async function render(
  shot: DirectorShot,
  catalog: DirectorGenerationCatalog = catalogWith(VCUBE)
) {
  await act(async () => {
    root.render(
      <DirectorActionPanel
        action="upscale"
        shot={shot}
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

const submitButton = (): HTMLButtonElement => {
  const btn = [...host.querySelectorAll('button')].find((b) =>
    b.textContent?.includes('✦')
  );
  if (!btn) throw new Error('submit button not found');
  return btn as HTMLButtonElement;
};

const rowTitles = () =>
  [...host.querySelectorAll('p')]
    .map((p) => p.textContent ?? '')
    .filter(
      (t) =>
        ['Resolution', 'Frame Rate', 'Mode'].includes(t) ||
        /Upscale factor/.test(t)
    );

const optionLabels = () =>
  [...host.querySelectorAll('button[aria-pressed]')].map(
    (b) => b.textContent ?? ''
  );

async function choose(label: string) {
  const btn = [...host.querySelectorAll('button[aria-pressed]')].find(
    (b) => b.textContent === label
  ) as HTMLButtonElement | undefined;
  if (!btn) throw new Error(`option ${label} not found`);
  await act(async () => {
    btn.click();
  });
}

async function clickSubmit() {
  await act(async () => {
    submitButton().click();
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
});

describe('Director 逐镜 Upscale → BytePlus vCube(LQW-45)', () => {
  it('三排选项是 vCube 字段表;没有 FlashVSR 的 Upscale factor / 质量档', async () => {
    await render(shotWith(4.2));
    expect(rowTitles()).toEqual(['Resolution', 'Frame Rate', 'Mode']);
    expect(optionLabels()).toEqual([
      '1080p HD',
      '1440p 2K',
      '4K',
      '30fps',
      '60fps',
      'Standard',
      'Pro',
    ]);
    expect(host.textContent).not.toMatch(/Upscale factor|2×|Maximum/);
  });

  it('价签 = 档位每秒价 × ceil(镜头秒数):默认 2K·30·Std 36 × 5,切档跟着变,Pro 走影子条', async () => {
    await render(shotWith(4.2));
    expect(submitButton().textContent).toBe('✦ 180 · Upscale Video');
    await choose('1080p HD');
    expect(submitButton().textContent).toBe('✦ 90 · Upscale Video');
    await choose('60fps');
    expect(submitButton().textContent).toBe('✦ 180 · Upscale Video');
    await choose('4K');
    expect(submitButton().textContent).toBe('✦ 445 · Upscale Video');
    await choose('30fps');
    expect(submitButton().textContent).toBe('✦ 270 · Upscale Video');
    await choose('1080p HD');
    await choose('Pro');
    expect(submitButton().textContent).toBe('✦ 535 · Upscale Video');
  });

  it('提交体:Standard 打主条、Pro 打影子条;resolution / duration / frameRate / videoMode,无 FlashVSR 键', async () => {
    await render(shotWith(4.2));
    await clickSubmit();
    expect(submitted[0]).toEqual({
      tool: 'video-upscale',
      modelSlug: 'byteplus-vcube',
      modelName: 'BytePlus vCube',
      shotId: 'shot-1',
      input: {
        prompt: '',
        videoUrl: VIDEO_URL,
        resolution: '2k',
        duration: 5,
        toolParams: { frameRate: 30, videoMode: 'standard' },
      },
    });

    submitted = [];
    await choose('1080p HD');
    await choose('Pro');
    await clickSubmit();
    expect(submitted[0]).toMatchObject({
      tool: 'video-upscale',
      modelSlug: 'byteplus-vcube-pro',
      input: {
        resolution: '1080p',
        duration: 5,
        toolParams: { frameRate: 30, videoMode: 'pro' },
      },
    });
  });

  it('秒数探不出:按 60 s 上限报价、提交体不带 duration(内核同样按 60 收)', async () => {
    const realCreate = document.createElement.bind(document);
    const spy = vi.spyOn(document, 'createElement').mockImplementation(((
      tag: string,
      options?: ElementCreationOptions
    ) => {
      const el = realCreate(tag, options);
      if (tag === 'video') {
        // <video> 也探不出(happy-dom 不解码):src 一设就报错。
        Object.defineProperty(el, 'src', {
          set() {
            queueMicrotask(() =>
              (el as HTMLVideoElement).onerror?.(new Event('error'))
            );
          },
        });
      }
      return el;
    }) as typeof document.createElement);
    await render(shotWith());
    spy.mockRestore();
    expect(submitButton().disabled).toBe(false);
    expect(submitButton().textContent).toBe('✦ 2160 · Upscale Video');
    await clickSubmit();
    expect(submitted[0].input).not.toHaveProperty('duration');
  });

  it('超过 60 s 的镜头灰钮并说明;Pro 影子条缺席时不摆 Pro', async () => {
    await render(shotWith(75));
    expect(submitButton().disabled).toBe(true);
    expect(host.textContent).toContain('upscales clips up to 60s');

    act(() => root.unmount());
    root = createRoot(host);
    await render(shotWith(4.2), catalogWith({ ...VCUBE, pro: undefined }));
    expect(optionLabels()).not.toContain('Pro');
    expect(submitButton().disabled).toBe(false);
  });

  it('目录里没有 vCube:面板呈不可用态', async () => {
    await render(shotWith(4.2), catalogWith(undefined));
    expect(host.textContent).toContain('This tool is unavailable right now.');
  });
});
