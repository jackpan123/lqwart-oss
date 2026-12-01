// @vitest-environment happy-dom
/**
 * 导演编辑器逐镜 Modify(LQW-127):钉 Edit Video 池默认条(Gemini Omni Flash,
 * 与 /suite/modify-video 裸路由同一条),价签 = creditsForVariant(默认条, 默认档)
 * × ceil(镜头秒数),提交体带同样的 duration / resolution —— 面上价 = 冻结 = 实扣。
 * 秒数未知按 30 秒计价、提交体不带 duration;超出默认条源片时长范围灰钮。
 * Extend 的价签与提交体不变(Upscale 自 LQW-45 起见 tests/video-suite/director-upscale.test.tsx)。
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  DirectorActionPanel,
  type DirectorActionKey,
  type DirectorGenerationCatalog,
} from '@/shared/blocks/director/director-action-panel';
import type { DirectorSubmitRequest } from '@/shared/blocks/director/use-director-generation';
import type { DirectorShot } from '@/shared/contracts/director';
import { sniffVideoMeta } from '@/shared/lib/video-duration';

vi.mock('@/shared/lib/video-duration', () => ({
  sniffVideoMeta: vi.fn(async () => null),
}));

const mockSniff = vi.mocked(sniffVideoMeta);

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const VIDEO_URL = 'https://media.example.com/uploads/media/shot.mp4';

const CATALOG: DirectorGenerationCatalog = {
  t2v: [],
  i2v: [],
  tools: {
    edit: {
      slug: 'gemini-omni-flash-edit',
      name: 'Gemini Omni Flash',
      credits: 160,
      unit: 'second',
      creditsByVariant: { '720p': 160 },
      resolutions: ['720p'],
    },
    extend: {
      slug: 'grok-extend-video',
      name: 'Grok Extend',
      credits: 708,
      unit: 'job',
    },
    upscale: {
      slug: 'flashvsr-upscale',
      name: 'FlashVSR',
      credits: 195,
      unit: 'job',
    },
  },
};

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

async function render(action: DirectorActionKey, shot: DirectorShot) {
  await act(async () => {
    root.render(
      <DirectorActionPanel
        action={action}
        shot={shot}
        shotLabel="1.1"
        sceneDescription=""
        catalog={CATALOG}
        onSubmit={async (req) => {
          submitted.push(req);
          return { ok: false, message: 'captured' };
        }}
        onClose={() => {}}
      />
    );
  });
  // 让探测的 promise / setState 落地。
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function submitButton(): HTMLButtonElement {
  const buttons = [...host.querySelectorAll('button')];
  const btn = buttons.find((b) => b.textContent?.includes('✦'));
  if (!btn) throw new Error('submit button not found');
  return btn as HTMLButtonElement;
}

async function typePrompt(text: string) {
  const textarea = host.querySelector('textarea');
  if (!textarea) throw new Error('textarea not found');
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      'value'
    )?.set;
    setter?.call(textarea, text);
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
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
  mockSniff.mockReset();
  mockSniff.mockResolvedValue(null);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

describe('Director Modify 钉 Edit Video 默认条(LQW-127)', () => {
  it('元数据 3.2 秒 → 价签 160 × 4,提交体带 duration 4 / resolution 720p', async () => {
    await render('modify', shotWith(3.2));
    expect(submitButton().textContent).toBe('✦ 640 · Modify Video');
    await typePrompt('Make the sky purple');
    await clickSubmit();
    expect(submitted).toEqual([
      {
        tool: 'modify-video',
        modelSlug: 'gemini-omni-flash-edit',
        modelName: 'Gemini Omni Flash',
        shotId: 'shot-1',
        input: {
          prompt: 'Make the sky purple',
          videoUrl: VIDEO_URL,
          resolution: '720p',
          duration: 4,
        },
      },
    ]);
    expect(mockSniff).not.toHaveBeenCalled();
  });

  it('元数据缺席时在浏览器探秒数:4.875 秒 → 160 × 5', async () => {
    mockSniff.mockResolvedValue({ seconds: 4.875, width: 1280, height: 720 });
    await render('modify', shotWith());
    expect(mockSniff).toHaveBeenCalledWith(VIDEO_URL);
    expect(submitButton().textContent).toBe('✦ 800 · Modify Video');
    await typePrompt('x');
    await clickSubmit();
    expect(submitted[0].input).toMatchObject({
      duration: 5,
      resolution: '720p',
    });
  });

  it('秒数未知 → 价签按 30 秒,提交体不带 duration', async () => {
    mockSniff.mockResolvedValue(null);
    const realCreate = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation(((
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
    await render('modify', shotWith());
    expect(submitButton().textContent).toBe(`✦ ${160 * 30} · Modify Video`);
    await typePrompt('x');
    expect(submitButton().disabled).toBe(false);
    await clickSubmit();
    expect(submitted[0].input).not.toHaveProperty('duration');
    expect(submitted[0].input).toMatchObject({ resolution: '720p' });
  });

  it('镜头 12 秒超出 Gemini 1–10 秒 → 提交钮灰,并有一句说明', async () => {
    await render('modify', shotWith(12));
    await typePrompt('x');
    expect(submitButton().disabled).toBe(true);
    expect(host.textContent).toContain(
      'This shot is 12s — Gemini Omni Flash edits 1s–10s clips.'
    );
    await clickSubmit();
    expect(submitted).toEqual([]);
  });

  it('计费秒数封顶 30:40 秒镜头价签按 min(ceil(秒), 30) = 30 秒计', async () => {
    // 找不到逐模型声明的条落缺省表(Kling O1 面,3–10 秒):40 秒同时被闸。
    const other: DirectorGenerationCatalog = {
      ...CATALOG,
      tools: {
        ...CATALOG.tools,
        edit: { ...CATALOG.tools.edit!, slug: 'no-such-edit-model' },
      },
    };
    await act(async () => {
      root.render(
        <DirectorActionPanel
          action="modify"
          shot={shotWith(40)}
          shotLabel="1.1"
          sceneDescription=""
          catalog={other}
          onSubmit={async () => ({ ok: false, message: 'x' })}
          onClose={() => {}}
        />
      );
    });
    expect(submitButton().textContent).toBe(`✦ ${160 * 30} · Modify Video`);
    expect(submitButton().disabled).toBe(true);
    expect(host.textContent).toContain('edits 3s–10s clips.');
  });

  // Upscale 自 LQW-45 起钉 BytePlus vCube(分档按秒),用例在 tests/video-suite/director-upscale.test.tsx。
  it('Extend 价签与提交体不变', async () => {
    await render('extend', shotWith(3.2));
    expect(submitButton().textContent).toBe('✦ 708 · Extend Video');
    await clickSubmit();
    expect(submitted[0]).toEqual({
      tool: 'extend-video',
      modelSlug: 'grok-extend-video',
      modelName: 'Grok Extend',
      shotId: 'shot-1',
      input: { prompt: '', videoUrl: VIDEO_URL, duration: 6 },
    });
    expect(mockSniff).not.toHaveBeenCalled();
  });
});
