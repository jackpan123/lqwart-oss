// @vitest-environment jsdom

/**
 * LQW-124:经 /api/storage/upload-media 中转的视频上传,限制句与前端体积闸
 * 都等于该路由的真实上限(60MB),路由 / 字段 / 录像弹框共用一个常量。
 *
 * ① 声明:所有 videoUpload 字段(含按模型覆写)的 maxFileBytes ≤ 共用常量,
 * ② 拒收句:超限给「This file is N MB — pick one under 60MB.」,字段没写
 *    maxFileBytes 时也按通道上限拦;
 * ③ 渲染:video-upscale 塞 150MB → 上传框报错、upload-media 零请求;
 *    1MB 照常发一次 upload-media。
 */
import { createElement, type ReactNode } from 'react';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { VIDEO_TOOLS, videoToolBySlug } from '@/shared/blocks/video-suite/data';
import type { VideoField } from '@/shared/blocks/video-suite/types';
import {
  MEDIA_UPLOAD_MAX_BYTES,
  MEDIA_UPLOAD_MAX_MB,
  mediaUploadSizeRejection,
} from '@/shared/lib/upload-limits';

vi.mock('@/core/i18n/navigation', () => ({
  Link: ({ children }: { children: ReactNode }) =>
    createElement('a', null, children),
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock('@/shared/contexts/app', () => ({
  useAppContext: () => ({
    user: { id: 'lqw-124-test-user' },
    setIsShowSignModal: vi.fn(),
  }),
}));

vi.mock('@/shared/blocks/image-suite/suite-shell', () => ({
  SuiteShell: ({ left, right }: { left: ReactNode; right: ReactNode }) =>
    createElement(
      'div',
      null,
      createElement('main', null, left),
      createElement('aside', null, right)
    ),
}));

vi.mock('@/shared/blocks/image-suite/asset-library', () => ({
  AssetLibrary: () => null,
}));

vi.mock('@/shared/blocks/image-suite/model-selector', () => ({
  ModelSelector: () => null,
}));

vi.mock('@/shared/blocks/image-suite/suite-dock', () => ({
  SuiteDock: () => null,
}));

vi.mock('@/shared/blocks/image-suite/image-history-dialog', () => ({
  ImageHistoryDialog: () => null,
}));

vi.mock('@/shared/blocks/image-suite/reference-picker-panel', () => ({
  ReferencePickerPanel: () => null,
}));

vi.mock('@/shared/blocks/image-suite/generation-cell', () => ({
  FailedGenerationCell: () => null,
  LiveGenerationCell: () => null,
}));

vi.mock('@/shared/lib/video-duration', () => ({
  sniffVideoMeta: vi.fn(async () => ({ seconds: 5, width: 720, height: 1280 })),
}));

const { VideoWorkbench } = await import(
  '@/shared/blocks/video-suite/workbench'
);

const MB = 1024 * 1024;

/** 递归收集配置里所有 videoUpload 字段(fields / fieldsByModel / 其余嵌套)。 */
function collectVideoUploads(
  node: unknown,
  path: string,
  out: Array<{
    path: string;
    field: Extract<VideoField, { kind: 'videoUpload' }>;
  }>,
  seen = new Set<unknown>()
) {
  if (!node || typeof node !== 'object' || seen.has(node)) return;
  seen.add(node);
  if ((node as { kind?: unknown }).kind === 'videoUpload') {
    out.push({
      path,
      field: node as Extract<VideoField, { kind: 'videoUpload' }>,
    });
  }
  for (const [key, value] of Object.entries(node)) {
    collectVideoUploads(value, `${path}.${key}`, out, seen);
  }
}

const allUploads = () => {
  const out: Parameters<typeof collectVideoUploads>[2] = [];
  for (const tool of VIDEO_TOOLS) collectVideoUploads(tool, tool.slug, out);
  return out;
};

const uploadOf = (slug: string, model?: string) => {
  const tool = videoToolBySlug(slug)!;
  // 模型没有独立覆写时落回 tool.fields(Edit Video 的 Kling O1 就是缺省面)。
  const fields = (model && tool.fieldsByModel?.[model]) || tool.fields;
  const field = fields.find((entry) => entry.kind === 'videoUpload');
  if (!field) throw new Error(`${slug}/${model} has no videoUpload`);
  return field as Extract<VideoField, { kind: 'videoUpload' }>;
};

describe('共用常量', () => {
  it('upload-media 通道上限是 60MB', () => {
    expect(MEDIA_UPLOAD_MAX_BYTES).toBe(60 * MB);
    expect(MEDIA_UPLOAD_MAX_MB).toBe(60);
  });
});

describe('videoUpload 字段声明(data.ts)', () => {
  it('所有写了 maxFileBytes 的字段都不大于通道上限,限制句里的 MB 数与之一致', () => {
    const uploads = allUploads().filter(
      ({ field }) => field.maxFileBytes !== undefined
    );
    expect(uploads.length).toBeGreaterThanOrEqual(9);
    for (const { path, field } of uploads) {
      expect(field.maxFileBytes, path).toBeLessThanOrEqual(
        MEDIA_UPLOAD_MAX_BYTES
      );
      const hinted = field.hint?.match(/(\d+)\s?MB/);
      if (hinted) {
        expect(Number(hinted[1]), path).toBe(field.maxFileBytes! / MB);
      }
    }
  });

  it('本票五面:限制句只改体积,其余逐字', () => {
    expect(uploadOf('video-upscale').hint).toBe(
      'MP4, MOV — up to 60MB, 1 min'
    );
    expect(uploadOf('video-upscale').maxDurationSeconds).toBe(60);
    expect(uploadOf('modify-video', 'kling-o1-edit').hint).toBe(
      'Supports MP4/MOV files, 60MB max file size, 3s–10s duration, 720px–2160px resolution'
    );
    expect(uploadOf('modify-video', 'kling-3-omni-edit').hint).toBe(
      'Supports MP4/MOV files, 60MB max file size, 3s–10s duration, 720px–2160px resolution'
    );
    expect(uploadOf('modify-video', 'grok-imagine-edit').hint).toBe(
      'Support MP4/MOV, 60MB max. 3–8s duration (truncated to 8s), max 854×480.'
    );
    for (const [slug, model] of [
      ['video-upscale', undefined],
      ['modify-video', 'kling-o1-edit'],
      ['modify-video', 'kling-3-omni-edit'],
      ['modify-video', 'grok-imagine-edit'],
      ['replace-character', 'kling-o1-replace'],
    ] as const) {
      expect(uploadOf(slug, model).maxFileBytes, `${slug}/${model}`).toBe(
        MEDIA_UPLOAD_MAX_BYTES
      );
    }
  });
});

describe('mediaUploadSizeRejection', () => {
  it('超限给拒收句,不超限返回 null', () => {
    expect(mediaUploadSizeRejection(150 * MB, MEDIA_UPLOAD_MAX_BYTES)).toBe(
      'This file is 150MB — pick one under 60MB.'
    );
    expect(
      mediaUploadSizeRejection(60 * MB, MEDIA_UPLOAD_MAX_BYTES)
    ).toBeNull();
    expect(mediaUploadSizeRejection(1 * MB, MEDIA_UPLOAD_MAX_BYTES)).toBeNull();
  });

  it('字段没写或写得比通道大时,仍按通道上限拦', () => {
    expect(mediaUploadSizeRejection(150 * MB)).toBe(
      'This file is 150MB — pick one under 60MB.'
    );
    expect(mediaUploadSizeRejection(150 * MB, 300 * MB)).toBe(
      'This file is 150MB — pick one under 60MB.'
    );
  });

  it('字段更严时按字段', () => {
    expect(mediaUploadSizeRejection(45 * MB, 30 * MB)).toBe(
      'This file is 45MB — pick one under 30MB.'
    );
  });
});

/* ------------------------------------------------------------------ *
 * 渲染:video-upscale 上传框
 * ------------------------------------------------------------------ */

const fetchMock = vi.fn();

/** 造一个 size 可控的 File(不真分配 150MB)。 */
function sizedVideo(bytes: number): File {
  const file = new File([new Uint8Array(16)], 'clip.mp4', {
    type: 'video/mp4',
  });
  Object.defineProperty(file, 'size', { value: bytes });
  return file;
}

const uploadMediaCalls = () =>
  fetchMock.mock.calls.filter(([url]) =>
    String(url).includes('/api/storage/upload-media')
  );

function renderUpscale() {
  const tool = videoToolBySlug('video-upscale')!;
  render(
    createElement(VideoWorkbench, {
      tool,
      models: [] as never,
      activeSlug: '',
    } as never)
  );
}

const videoInput = () => {
  const input = document.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) throw new Error('no file input');
  return input;
};

beforeEach(() => {
  window.localStorage.clear();
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: unknown) => {
    if (String(url).includes('/api/storage/upload-media')) {
      return {
        ok: true,
        json: async () => ({
          code: 0,
          data: { url: 'https://media.example.com/uploads/abc.mp4' },
        }),
      };
    }
    return { ok: false, json: async () => ({}) };
  });
  vi.stubGlobal('fetch', fetchMock);
  window.history.replaceState = vi.fn();
  URL.createObjectURL = vi.fn(() => 'blob:preview');
  URL.revokeObjectURL = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('video-upscale 上传框(前端体积闸)', () => {
  it('限制句写 60MB', () => {
    renderUpscale();
    expect(screen.getByText('MP4, MOV — up to 60MB, 1 min')).toBeTruthy();
  });

  it('150MB 当场报错,upload-media 零请求', async () => {
    renderUpscale();
    await act(async () => {
      fireEvent.change(videoInput(), {
        target: { files: [sizedVideo(150 * MB)] },
      });
    });
    await waitFor(() =>
      expect(
        screen.getByText('This file is 150MB — pick one under 60MB.')
      ).toBeTruthy()
    );
    expect(uploadMediaCalls()).toHaveLength(0);
  });

  it('1MB 照常发一次 upload-media', async () => {
    renderUpscale();
    await act(async () => {
      fireEvent.change(videoInput(), {
        target: { files: [sizedVideo(1 * MB)] },
      });
    });
    await waitFor(() => expect(uploadMediaCalls()).toHaveLength(1));
    expect(screen.queryByText(/pick one under/)).toBeNull();
  });
});
