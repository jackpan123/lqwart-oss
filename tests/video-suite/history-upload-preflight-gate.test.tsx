// @vitest-environment jsdom

/**
 * LQW-167:视频面经 History 弹层「Upload Videos」磁贴上传的路径,也改成
 * 先判后传。
 *
 * 此前(image-history-dialog.tsx 的 handleUploadFiles)选完文件整份直传给
 * /api/assets/upload 拿到 R2 地址,回槽后才由 video-form-panel 的
 * setVideoUploadChecked / setPickerUploadChecked 对远端地址探测拒收 —— 与
 * LQW-166 修的槽内 Upload/Replace 入口同一个坑,只是换了一条上传通道。
 * 改后:弹层收到 `onBeforeUpload`(可选 prop)时先用本地 blob URL 探元数据,
 * 量得出且越界(时长/边长/体积)就地拒收,零次 /api/assets/upload;量不出
 * 退回今天的先传后探。判据与槽内路径共用同一份纯函数
 * (videoUploadRejection / pickerVideoConstraintRejection / mediaUploadSizeRejection),
 * 不写第二份拒收句。
 *
 * 两类槽各一组:
 * - pickerUpload(Motion Sync 动作参考槽,field.videoConstraints,空态点
 *   「Upload video」入口开弹层);
 * - videoUpload(Edit Video · Grok 面,field.maxDurationSeconds,空态点
 *   「History」链开弹层)。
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

import { EDIT_VIDEO_MODEL_DECOR } from '@/shared/blocks/image-suite/video-decor';
import { videoToolBySlug } from '@/shared/blocks/video-suite/data';
import { sniffVideoMeta } from '@/shared/lib/video-duration';

vi.mock('@/core/i18n/navigation', () => ({
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock('@/shared/contexts/app', () => ({
  useAppContext: () => ({
    user: { id: 'lqw-167-test-user' },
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

vi.mock('@/shared/lib/video-duration', () => ({
  sniffVideoMeta: vi.fn(),
}));

const { VideoWorkbench } = await import(
  '@/shared/blocks/video-suite/workbench'
);

const MOTION_TOOL = videoToolBySlug('motion-sync')!;
const EDIT_TOOL = videoToolBySlug('modify-video')!;

function poolModel(slug: string, credits: number, extra: Record<string, unknown> = {}) {
  return {
    ...EDIT_VIDEO_MODEL_DECOR[slug],
    slug,
    name: slug,
    credits,
    unit: 'second',
    ...extra,
  };
}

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

const GROK = poolModel('grok-imagine-edit', 89);

const UPLOADED_URL = 'https://media.example.com/uploads/from-history.mp4';

const fetchMock = vi.fn();

const assetUploadCalls = () =>
  fetchMock.mock.calls.filter(([url]) =>
    String(url).includes('/api/assets/upload')
  );
const mediaUploadCalls = () =>
  fetchMock.mock.calls.filter(([url]) =>
    String(url).includes('/api/storage/upload-media')
  );

beforeEach(() => {
  window.localStorage.clear();
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: unknown) => {
    const href = String(url);
    if (href.includes('/api/assets/upload')) {
      return {
        ok: true,
        json: async () => ({
          success: true,
          data: { items: [{ url: UPLOADED_URL }] },
        }),
      };
    }
    if (href.startsWith('/api/assets?') || href === '/api/assets') {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          data: { items: [], nextCursor: null },
        }),
      };
    }
    if (href.includes('/api/storage/upload-media')) {
      return {
        ok: true,
        json: async () => ({ code: 0, data: { url: UPLOADED_URL } }),
      };
    }
    return { ok: false, json: async () => ({}) };
  });
  vi.stubGlobal('fetch', fetchMock);
  window.history.replaceState = vi.fn();
  URL.createObjectURL = vi.fn(() => 'blob:history-upload-preview');
  URL.revokeObjectURL = vi.fn();
  vi.mocked(sniffVideoMeta).mockReset();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** 弹层自己的隐藏 file input(「Upload Videos」磁贴点开的那一只)。 */
const historyUploadInput = () => {
  const dialog = screen.getByTestId('image-history');
  return dialog.querySelector('input[type=file]') as HTMLInputElement;
};

const pickHistoryFile = async (file: File) => {
  const input = historyUploadInput();
  if (!input) throw new Error('no history upload input');
  await act(async () => {
    fireEvent.change(input, { target: { files: [file] } });
  });
};

describe('pickerUpload:Motion Sync 动作参考槽(History 弹层 Upload Videos 磁贴)', () => {
  it('超时长(35s > 30s 上限):就地拒收,零次 assets/upload,槽保持空态', async () => {
    vi.mocked(sniffVideoMeta).mockResolvedValue({
      seconds: 35,
      width: 720,
      height: 1280,
    });
    render(
      <VideoWorkbench
        tool={MOTION_TOOL}
        models={[KLING_26_MOTION] as never}
        activeSlug="kling-2-6-motion"
      />
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Upload video' }));
    await pickHistoryFile(new File(['x'], 'clip.mp4', { type: 'video/mp4' }));
    await waitFor(() =>
      expect(
        screen.getByText('Video too long. Maximum: 30s, your video: 35s.')
      ).toBeTruthy()
    );
    expect(assetUploadCalls()).toHaveLength(0);
    expect(mediaUploadCalls()).toHaveLength(0);
    expect(screen.getByText('Choose a motion clip')).toBeTruthy();
  });

  it('超体积(150MB > 60MB 上限):就地拒收,零次 assets/upload', async () => {
    render(
      <VideoWorkbench
        tool={MOTION_TOOL}
        models={[KLING_26_MOTION] as never}
        activeSlug="kling-2-6-motion"
      />
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Upload video' }));
    const bigFile = new File([new Uint8Array(1)], 'big.mp4', {
      type: 'video/mp4',
    });
    Object.defineProperty(bigFile, 'size', { value: 150 * 1024 * 1024 });
    await pickHistoryFile(bigFile);
    await waitFor(() =>
      expect(
        screen.getByText('This file is 150MB — pick one under 60MB.')
      ).toBeTruthy()
    );
    expect(assetUploadCalls()).toHaveLength(0);
    expect(mediaUploadCalls()).toHaveLength(0);
    // 体积闸在时长探测之前:不该因为体积拒收就去探元数据。
    expect(sniffVideoMeta).not.toHaveBeenCalled();
  });

  it('合规片(10s / 720×1280):发 1 次 assets/upload 并落槽', async () => {
    vi.mocked(sniffVideoMeta).mockResolvedValue({
      seconds: 10,
      width: 720,
      height: 1280,
    });
    render(
      <VideoWorkbench
        tool={MOTION_TOOL}
        models={[KLING_26_MOTION] as never}
        activeSlug="kling-2-6-motion"
      />
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Upload video' }));
    await pickHistoryFile(new File(['x'], 'clip.mp4', { type: 'video/mp4' }));
    await waitFor(() => expect(assetUploadCalls()).toHaveLength(1));
    await waitFor(() =>
      expect(
        Array.from(document.querySelectorAll('video[src]')).some(
          (node) => node.getAttribute('src') === UPLOADED_URL
        )
      ).toBe(true)
    );
    expect(mediaUploadCalls()).toHaveLength(0);
    expect(screen.queryByText(/too long|too short|out of range|pick one under/)).toBeNull();
  });

  it('本地探不出(<video> 与字节嗅探都空):退回先传后探,仍发 1 次 assets/upload', async () => {
    vi.mocked(sniffVideoMeta).mockResolvedValue(null);
    const originalSrc = Object.getOwnPropertyDescriptor(
      HTMLMediaElement.prototype,
      'src'
    );
    Object.defineProperty(HTMLMediaElement.prototype, 'src', {
      configurable: true,
      set(this: HTMLMediaElement) {
        queueMicrotask(() => this.dispatchEvent(new Event('loadedmetadata')));
      },
      get() {
        return '';
      },
    });
    try {
      render(
        <VideoWorkbench
          tool={MOTION_TOOL}
          models={[KLING_26_MOTION] as never}
          activeSlug="kling-2-6-motion"
        />
      );
      fireEvent.click(
        await screen.findByRole('button', { name: 'Upload video' })
      );
      await pickHistoryFile(new File(['x'], 'clip.mp4', { type: 'video/mp4' }));
      await waitFor(() => expect(assetUploadCalls()).toHaveLength(1));
      await waitFor(() =>
        expect(
          Array.from(document.querySelectorAll('video[src]')).some(
            (node) => node.getAttribute('src') === UPLOADED_URL
          )
        ).toBe(true)
      );
      expect(
        screen.queryByText(/too long|too short|out of range|pick one under/)
      ).toBeNull();
    } finally {
      if (originalSrc) {
        Object.defineProperty(HTMLMediaElement.prototype, 'src', originalSrc);
      }
    }
  });
});

describe('videoUpload:Edit Video · Grok 面(History 弹层 Upload Videos 磁贴)', () => {
  it('超时长(10.2s > 8s 上限):就地拒收,零次 assets/upload,拒收句同槽内路径', async () => {
    vi.mocked(sniffVideoMeta).mockResolvedValue({
      seconds: 10.2,
      width: 854,
      height: 480,
    });
    render(
      <VideoWorkbench
        tool={EDIT_TOOL}
        models={[GROK] as never}
        activeSlug="grok-imagine-edit"
      />
    );
    fireEvent.click(await screen.findByRole('button', { name: 'History' }));
    await pickHistoryFile(new File(['x'], 'clip.mp4', { type: 'video/mp4' }));
    await waitFor(() =>
      expect(
        screen.getByText('This video is 10.2s — pick one that is 8s or shorter.')
      ).toBeTruthy()
    );
    expect(assetUploadCalls()).toHaveLength(0);
    expect(mediaUploadCalls()).toHaveLength(0);
    expect(document.querySelector('video[src]')).toBeNull();
  });

  it('合规片(6s):发 1 次 assets/upload 并落槽', async () => {
    vi.mocked(sniffVideoMeta).mockResolvedValue({
      seconds: 6,
      width: 854,
      height: 480,
    });
    render(
      <VideoWorkbench
        tool={EDIT_TOOL}
        models={[GROK] as never}
        activeSlug="grok-imagine-edit"
      />
    );
    fireEvent.click(await screen.findByRole('button', { name: 'History' }));
    await pickHistoryFile(new File(['x'], 'clip.mp4', { type: 'video/mp4' }));
    await waitFor(() => expect(assetUploadCalls()).toHaveLength(1));
    await waitFor(() =>
      expect(document.querySelector('video[src]')?.getAttribute('src')).toBe(
        UPLOADED_URL
      )
    );
    expect(mediaUploadCalls()).toHaveLength(0);
    expect(screen.queryByText(/pick one that is/)).toBeNull();
  });
});
