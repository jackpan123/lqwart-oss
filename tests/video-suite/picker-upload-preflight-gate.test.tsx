// @vitest-environment jsdom

/**
 * LQW-166(续①videoUpload 那批):pickerUpload 主入口(Motion Sync 动作参考槽,
 * field.videoConstraints)的时长/边长闸改「先判后传」。
 *
 * 此前(setPickerUploadChecked)选完文件先把整份文件 POST 给
 * /api/storage/upload-media 拿到 R2 地址后才探元数据,超限才拒收。改后:
 * onUploadFiles 主入口选完文件先用本地 blob URL 探元数据(与
 * setPickerUploadChecked 共用同一个纯函数 pickerVideoConstraintRejection),
 * 量得出且超限就地拒收(零次 upload-media);量不出退回今天的先传后探。
 *
 * 这个入口只在槽**已有值**时才会触发(Replace / Upload hover 钮 ——
 * 首次从空态选文件走的是 History 弹层自己的上传通道,在
 * image-history-dialog.tsx 里,不在本票 scope),所以每条用例先用
 * saveVideoDraft 预置一段已落槽的参考片,再点 Upload 钮换一段。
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

import { saveVideoDraft } from '@/shared/blocks/image-suite/creation-memory';
import { videoToolBySlug } from '@/shared/blocks/video-suite/data';
import { sniffVideoMeta } from '@/shared/lib/video-duration';

vi.mock('@/core/i18n/navigation', () => ({
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock('@/shared/contexts/app', () => ({
  useAppContext: () => ({
    user: { id: 'lqw-166-picker-test-user' },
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
  sniffVideoMeta: vi.fn(),
}));

const { VideoWorkbench } = await import(
  '@/shared/blocks/video-suite/workbench'
);

const MOTION_TOOL = videoToolBySlug('motion-sync')!;

const POOL_BASE = {
  tagline: 'x',
  durations: [] as number[],
  resolutions: [] as string[],
  t2vAspectRatios: [] as string[],
  audio: false,
  order: 0,
};

// kling-2-6-motion:默认表(motionReferenceField 3–30s、partial 10s,
// 340–3850px);Character Orientation 缺省 Exact(video)→ 上限 30s。
const KLING_26_MOTION = {
  ...POOL_BASE,
  slug: 'kling-2-6-motion',
  name: 'Kling 2.6',
  credits: 107,
  unit: 'second',
  routeSlug: 'kling2-6',
};

const IMAGE_URL = 'https://media.example.com/test/crane.png';
const OLD_VIDEO_URL = 'https://media.example.com/test/pumpitup.mp4';
const NEW_VIDEO_URL = 'https://media.example.com/uploads/new-motion-clip.mp4';

const fetchMock = vi.fn();

const uploadMediaCalls = () =>
  fetchMock.mock.calls.filter(([url]) =>
    String(url).includes('/api/storage/upload-media')
  );

/** 参考片槽有货态右上「Upload」钮同容器里的隐藏 file input(与
 * motion-sync-yellow-batch.test.tsx 的 Replace 用例同一取法)。 */
const referenceUploadInput = async () => {
  const button = await screen.findByRole('button', { name: 'Upload' });
  const input = button.parentElement!.parentElement!.querySelector(
    'input[type=file]'
  ) as HTMLInputElement;
  if (!input) throw new Error('no reference slot file input');
  return input;
};

const selectFile = async (input: HTMLInputElement, file: File) => {
  await act(async () => {
    fireEvent.change(input, { target: { files: [file] } });
  });
};

beforeEach(() => {
  window.localStorage.clear();
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: unknown) => {
    if (String(url).includes('/api/storage/upload-media')) {
      return {
        ok: true,
        json: async () => ({ code: 0, data: { url: NEW_VIDEO_URL } }),
      };
    }
    return { ok: false, json: async () => ({}) };
  });
  vi.stubGlobal('fetch', fetchMock);
  window.history.replaceState = vi.fn();
  URL.createObjectURL = vi.fn(() => 'blob:motion-ref-preview');
  URL.revokeObjectURL = vi.fn();
  vi.mocked(sniffVideoMeta).mockReset();
  saveVideoDraft('motion-sync', {
    input: { imageUrl: IMAGE_URL, videoUrl: OLD_VIDEO_URL },
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('时长闸:Motion Sync 参考片槽(kling-2-6-motion,Exact 上限 30s)', () => {
  it('换上 35s 的片:零次 upload-media,落回空态,拒收句原文', async () => {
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
    const input = await referenceUploadInput();
    await selectFile(
      input,
      new File(['x'], 'clip.mp4', { type: 'video/mp4' })
    );
    await waitFor(() =>
      expect(
        screen.getByText('Video too long. Maximum: 30s, your video: 35s.')
      ).toBeTruthy()
    );
    expect(uploadMediaCalls()).toHaveLength(0);
    // 落回空态:旧参考片被清空,不是仍显示 OLD_VIDEO_URL。
    expect(
      Array.from(document.querySelectorAll('video[src]')).map((node) =>
        node.getAttribute('src')
      )
    ).not.toContain(OLD_VIDEO_URL);
    expect(screen.getByText('Choose a motion clip')).toBeTruthy();
    // 本地探测喂的是 blob URL,不是 R2 地址。
    expect(
      vi.mocked(sniffVideoMeta).mock.calls.some((call) =>
        String(call[0]).startsWith('blob:')
      )
    ).toBe(true);
  });

  it('换上 10s / 720×1280 合规片:发 1 次 upload-media,换成新地址', async () => {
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
    const input = await referenceUploadInput();
    await selectFile(
      input,
      new File(['x'], 'clip.mp4', { type: 'video/mp4' })
    );
    await waitFor(() => expect(uploadMediaCalls()).toHaveLength(1));
    await waitFor(() =>
      expect(
        Array.from(document.querySelectorAll('video[src]')).some(
          (node) => node.getAttribute('src') === NEW_VIDEO_URL
        )
      ).toBe(true)
    );
    expect(screen.queryByText(/too long|too short|out of range/)).toBeNull();
    expect(
      vi.mocked(sniffVideoMeta).mock.calls.some((call) =>
        String(call[0]).startsWith('blob:')
      )
    ).toBe(true);
  });
});

describe('边长闸:Motion Sync 参考片槽(340–3850px per side)', () => {
  it('换上 200×356 的片:零次 upload-media,落回空态,拒收句原文', async () => {
    vi.mocked(sniffVideoMeta).mockResolvedValue({
      seconds: 8,
      width: 200,
      height: 356,
    });
    render(
      <VideoWorkbench
        tool={MOTION_TOOL}
        models={[KLING_26_MOTION] as never}
        activeSlug="kling-2-6-motion"
      />
    );
    const input = await referenceUploadInput();
    await selectFile(
      input,
      new File(['x'], 'clip.mp4', { type: 'video/mp4' })
    );
    await waitFor(() =>
      expect(
        screen.getByText(
          'Video resolution out of range. Each side must be 340–3850px.'
        )
      ).toBeTruthy()
    );
    expect(uploadMediaCalls()).toHaveLength(0);
  });
});

describe('本地探测超时(LQW-171):挂住的本地探测按超时放行,远端探测仍能拒收超限片', () => {
  it(
    'Replace 换片:本地探测挂住,~5s 硬超时后放行(有货态可见处理中浮层),发 1 次 upload-media;随后远端探测量出超限 → 落回空态并报拒收句',
    async () => {
      vi.mocked(sniffVideoMeta).mockImplementation((url: unknown) => {
        // 本地 blob URL 探测永不 settle(模拟挂住);远端 R2 地址探测量出超限片。
        if (String(url).startsWith('blob:')) return new Promise(() => {});
        return Promise.resolve({ seconds: 35, width: 720, height: 1280 });
      });
      render(
        <VideoWorkbench
          tool={MOTION_TOOL}
          models={[KLING_26_MOTION] as never}
          activeSlug="kling-2-6-motion"
        />
      );
      const input = await referenceUploadInput();
      await selectFile(
        input,
        new File(['x'], 'clip.mp4', { type: 'video/mp4' })
      );
      // 有货态槽位在本地探测期间不是空白不动:旧素材上盖着处理中浮层。
      expect(screen.getByText('Checking…')).toBeTruthy();
      // 本地探测挂住:~5s 硬超时到点后按「探不出」处理放行,发 1 次 upload-media。
      await waitFor(() => expect(uploadMediaCalls()).toHaveLength(1), {
        timeout: 8000,
      });
      // 远端探测(预算 ~20s)量出 35s 超限:落回空态、拒收句原文。
      await waitFor(
        () =>
          expect(
            screen.getByText('Video too long. Maximum: 30s, your video: 35s.')
          ).toBeTruthy(),
        { timeout: 8000 }
      );
      expect(
        Array.from(document.querySelectorAll('video[src]')).map((node) =>
          node.getAttribute('src')
        )
      ).not.toContain(NEW_VIDEO_URL);
      expect(screen.getByText('Choose a motion clip')).toBeTruthy();
      expect(uploadMediaCalls()).toHaveLength(1);
    },
    15000
  );
});

describe('本地探不出:退回今天的先传后探', () => {
  it('<video> 与字节嗅探两条路都探不出:仍发 1 次 upload-media,结局按远端探测(同样探不出 → 放行落槽)', async () => {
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
      const input = await referenceUploadInput();
      await selectFile(
        input,
        new File(['x'], 'clip.mp4', { type: 'video/mp4' })
      );
      await waitFor(() => expect(uploadMediaCalls()).toHaveLength(1));
      await waitFor(() =>
        expect(
          Array.from(document.querySelectorAll('video[src]')).some(
            (node) => node.getAttribute('src') === NEW_VIDEO_URL
          )
        ).toBe(true)
      );
      expect(uploadMediaCalls()).toHaveLength(1);
      expect(
        screen.queryByText(/too long|too short|out of range/)
      ).toBeNull();
    } finally {
      if (originalSrc) {
        Object.defineProperty(HTMLMediaElement.prototype, 'src', originalSrc);
      }
    }
  });
});

describe('体积闸:Motion Sync 参考片槽(maxFileBytes=60MB)', () => {
  it('换上 150MB 的片:零次 upload-media,落回空态,拒收句原文', async () => {
    // 草稿里的旧参考片挂载时会被探一次元数据;mockReset 后返回 undefined 会让
    // probeVideoMeta 的 `.catch` 抛未处理拒绝(LQW-169 顺手补上)。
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
    const input = await referenceUploadInput();
    // 创建 150MB 的假 File
    const largeFile = new File(
      [new ArrayBuffer(150 * 1024 * 1024)],
      'oversized.mp4',
      { type: 'video/mp4' }
    );
    await selectFile(input, largeFile);
    await waitFor(() =>
      expect(
        screen.getByText(/This file is 150MB — pick one under 60MB\./)
      ).toBeTruthy()
    );
    expect(uploadMediaCalls()).toHaveLength(0);
    // 落回空态
    expect(
      Array.from(document.querySelectorAll('video[src]')).map((node) =>
        node.getAttribute('src')
      )
    ).not.toContain(OLD_VIDEO_URL);
    expect(screen.getByText('Choose a motion clip')).toBeTruthy();
  });
});
