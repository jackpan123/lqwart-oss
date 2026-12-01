// @vitest-environment jsdom

/**
 * LQW-223:pickerUpload 图片槽(Motion Sync 主体)经 Image History ›
 * Upload Images 上传成功后,弹框自动关;点选格子LQW-263 起 Frame to Video 起始/终帧槽同样上传后关;点选不关。用真实的 ImageHistoryDialog。
 */
import type { ReactNode } from 'react';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { VIDEO_MODEL_DECOR } from '@/shared/blocks/image-suite/video-decor';
import { videoToolBySlug } from '@/shared/blocks/video-suite/data';

vi.mock('@/core/i18n/navigation', () => ({
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock('@/shared/contexts/app', () => ({
  useAppContext: () => ({
    user: { id: 'lqw-223-test-user' },
    setIsShowSignModal: vi.fn(),
  }),
}));

vi.mock('@/shared/blocks/image-suite/suite-shell', () => ({
  SuiteShell: ({ left, right }: { left: ReactNode; right: ReactNode }) => (
    <div>
      <main>{left}</main>
      <aside>{right}</aside>
    </div>
  ),
}));

vi.mock('@/shared/blocks/image-suite/asset-library', () => ({
  AssetLibrary: () => <div data-testid="asset-library" />,
}));

vi.mock('@/shared/blocks/image-suite/model-selector', () => ({
  ModelSelector: () => null,
}));

vi.mock('@/shared/blocks/image-suite/suite-dock', () => ({
  SuiteDock: () => null,
}));

// 与 LQW-166 那两批不同:这里就是要测真实的 ImageHistoryDialog(弹层内
// Upload Videos 磁贴那条路),所以不 mock 它。

vi.mock('@/shared/blocks/image-suite/reference-picker-panel', () => ({
  ReferencePickerPanel: () => null,
}));

vi.mock('@/shared/blocks/image-suite/generation-cell', () => ({
  FailedGenerationCell: () => null,
  LiveGenerationCell: () => null,
}));

const { VideoWorkbench } = await import(
  '@/shared/blocks/video-suite/workbench'
);

const MOTION_TOOL = videoToolBySlug('motion-sync')!;
const F2V_TOOL = videoToolBySlug('animate-video')!;

const KLING_26_MOTION = {
  tagline: 'x',
  durations: [] as number[],
  resolutions: [] as string[],
  t2vAspectRatios: [] as string[],
  audio: false,
  order: 0,
  slug: 'kling-2-6-motion',
  name: 'Kling 2.6',
  credits: 107,
  unit: 'second',
  routeSlug: 'kling2-6',
};
const PIXVERSE = {
  ...VIDEO_MODEL_DECOR['pixverse-v6'],
  slug: 'pixverse-v6',
  name: 'PixVerse V6',
  credits: 300,
  unit: 'job',
};

const UPLOADED_URL = 'https://media.example.com/uploads/subject.png';
const fetchMock = vi.fn();
const PICKED_URL = 'https://media.example.com/library/picked.png';
let libraryItems: Record<string, unknown>[] = [];
let uploadResult: { data: { urls: string[] } };

beforeEach(() => {
  window.localStorage.clear();
  uploadResult = { data: { urls: [UPLOADED_URL] } };
  libraryItems = [];
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: unknown) => {
    const href = String(url);
    if (href.includes('/api/storage/upload-image')) {
      return { ok: true, json: async () => uploadResult };
    }
    if (href.startsWith('/api/assets')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          data: { items: libraryItems, nextCursor: null },
        }),
      };
    }
    return { ok: false, json: async () => ({}) };
  });
  vi.stubGlobal('fetch', fetchMock);
  window.history.replaceState = vi.fn();
  URL.createObjectURL = vi.fn(() => 'blob:history-upload-preview');
  URL.revokeObjectURL = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const pickHistoryImage = async () => {
  const input = screen
    .getByTestId('image-history')
    .querySelector('input[type=file]') as HTMLInputElement;
  await act(async () => {
    fireEvent.change(input, {
      target: { files: [new File(['x'], 'p.png', { type: 'image/png' })] },
    });
  });
};

describe('Upload Images 上传后关弹框', () => {
  it('Motion Sync 主体槽:上传成功 → 弹框关,图落槽', async () => {
    render(
      <VideoWorkbench
        tool={MOTION_TOOL}
        models={[KLING_26_MOTION] as never}
        activeSlug="kling-2-6-motion"
      />
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Upload Image' }));
    await pickHistoryImage();
    await waitFor(() => expect(screen.queryByTestId('image-history')).toBeNull());
    expect(
      Array.from(document.querySelectorAll('img')).some(
        (n) => n.getAttribute('src') === UPLOADED_URL
      )
    ).toBe(true);
  });

  it('Motion Sync 主体槽:上传失败 → 弹框不关并显示错误', async () => {
    uploadResult = { data: { urls: [] } };
    render(
      <VideoWorkbench
        tool={MOTION_TOOL}
        models={[KLING_26_MOTION] as never}
        activeSlug="kling-2-6-motion"
      />
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Upload Image' }));
    await pickHistoryImage();
    await waitFor(() =>
      expect(
        screen.getByText('Upload failed — please try another image.')
      ).toBeTruthy()
    );
    expect(screen.getByTestId('image-history')).toBeTruthy();
  });

  const openF2vHistory = () => {
    render(
      <VideoWorkbench
        tool={F2V_TOOL}
        models={[PIXVERSE] as never}
        activeSlug="pixverse-v6"
      />
    );
    fireEvent.click(screen.getAllByText('History')[0]);
  };

  it('Frame to Video 起始帧:上传成功 → 弹框关,图落槽', async () => {
    openF2vHistory();
    await pickHistoryImage();
    await waitFor(() => expect(screen.queryByTestId('image-history')).toBeNull());
    expect(
      Array.from(document.querySelectorAll('img')).some(
        (n) => n.getAttribute('src') === UPLOADED_URL
      )
    ).toBe(true);
  });

  it('Frame to Video 起始帧:上传失败 → 弹框不关并显示错误', async () => {
    uploadResult = { data: { urls: [] } };
    openF2vHistory();
    await pickHistoryImage();
    await waitFor(() =>
      expect(
        screen.getByText('Upload failed — please try another image.')
      ).toBeTruthy()
    );
    expect(screen.getByTestId('image-history')).toBeTruthy();
  });

  it('Frame to Video 起始帧:点网格里现成的图 → 落槽,弹框不关', async () => {
    libraryItems = [
      {
        id: 'a1',
        createdAt: 1_700_000_000_000,
        groupKey: '2026-09',
        kind: 'image',
        contentType: 'image/png',
        url: PICKED_URL,
        thumbUrl: null,
        width: 512,
        height: 512,
        durationMs: null,
        resolutionLabel: null,
        prompt: 'pic',
        title: null,
        modelSlug: null,
        toolSlug: null,
        favorite: false,
        labelIds: [],
        folderId: null,
        jobId: null,
        source: 'kernel',
      },
    ];
    openF2vHistory();
    fireEvent.click(await screen.findByTestId('image-history-item'));
    await waitFor(() =>
      expect(
        Array.from(document.querySelectorAll('img')).some(
          (n) => n.getAttribute('src') === PICKED_URL
        )
      ).toBe(true)
    );
    expect(screen.getByTestId('image-history')).toBeTruthy();
  });
});
