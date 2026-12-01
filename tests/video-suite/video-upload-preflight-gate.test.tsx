// @vitest-environment jsdom

/**
 * LQW-166:videoUpload 槽的时长/边长闸改「先判后传」。
 *
 * 此前选完文件先把整份文件 POST 给 /api/storage/upload-media 拿到 R2 地址后
 * 才探元数据,超限才拒收 —— QA 2026-09-27 在生产实测:Edit Video · Grok 面放
 * 10.24s 的片,先发了一次 upload-media 才报「This video is 10.2s — pick one
 * that is 8s or shorter.」。改后:选完文件先用本地 blob URL 探元数据,量得出
 * 且超限就地拒收(零次 upload-media);量不出退回先传后探。
 *
 * 本地探测复用同一个 probeVideoMeta(<video preload=metadata> + 字节嗅探两条路
 * 赛跑),这里把字节嗅探(sniffVideoMeta)mock 成可控值 —— 与 edit-video 那批
 * 账本测试同一手法。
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
    user: { id: 'lqw-166-test-user' },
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

const TOOL = videoToolBySlug('modify-video')!;

function poolModel(slug: string, credits: number) {
  return {
    ...EDIT_VIDEO_MODEL_DECOR[slug],
    slug,
    name: slug,
    credits,
    unit: 'second',
  };
}

const GROK = poolModel('grok-imagine-edit', 89);
const KLING_O1 = poolModel('kling-o1-edit', 195);

const fetchMock = vi.fn();

const uploadMediaCalls = () =>
  fetchMock.mock.calls.filter(([url]) =>
    String(url).includes('/api/storage/upload-media')
  );

const fileInput = () => {
  const input = document.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) throw new Error('no file input');
  return input;
};

const selectFile = async (file: File) => {
  await act(async () => {
    fireEvent.change(fileInput(), { target: { files: [file] } });
  });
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
          data: { url: 'https://media.example.com/uploads/clip.mp4' },
        }),
      };
    }
    return { ok: false, json: async () => ({}) };
  });
  vi.stubGlobal('fetch', fetchMock);
  window.history.replaceState = vi.fn();
  URL.createObjectURL = vi.fn(() => 'blob:local-preview');
  URL.revokeObjectURL = vi.fn();
  vi.mocked(sniffVideoMeta).mockReset();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('时长闸(账本 8-9 同款措辞):Grok 面', () => {
  it('放 10.2s 源片:零次 upload-media,不落槽,拒收句原文', async () => {
    vi.mocked(sniffVideoMeta).mockResolvedValue({
      seconds: 10.2,
      width: 854,
      height: 480,
    });
    render(
      <VideoWorkbench
        tool={TOOL}
        models={[GROK] as never}
        activeSlug="grok-imagine-edit"
      />
    );
    await selectFile(new File(['x'], 'clip.mp4', { type: 'video/mp4' }));
    await waitFor(() =>
      expect(
        screen.getByText('This video is 10.2s — pick one that is 8s or shorter.')
      ).toBeTruthy()
    );
    expect(uploadMediaCalls()).toHaveLength(0);
    expect(document.querySelector('video[src]')).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Upload or choose a video' })
    ).toBeTruthy();
  });

  it('放 6s 源片:合规,发 1 次 upload-media 并落槽,不提交生成', async () => {
    vi.mocked(sniffVideoMeta).mockResolvedValue({
      seconds: 6,
      width: 854,
      height: 480,
    });
    render(
      <VideoWorkbench
        tool={TOOL}
        models={[GROK] as never}
        activeSlug="grok-imagine-edit"
      />
    );
    await selectFile(new File(['x'], 'clip.mp4', { type: 'video/mp4' }));
    await waitFor(() => expect(uploadMediaCalls()).toHaveLength(1));
    await waitFor(() =>
      expect(document.querySelector('video[src]')?.getAttribute('src')).toBe(
        'https://media.example.com/uploads/clip.mp4'
      )
    );
    expect(screen.queryByText(/pick one that is/)).toBeNull();
    expect(
      fetchMock.mock.calls.some(([input]) =>
        String(input).startsWith('/api/forms/creations/')
      )
    ).toBe(false);
  });
});

describe('边长闸(账本 3-7 同款措辞):Kling O1 面', () => {
  it('放 854×480 源片:零次 upload-media,不落槽,拒收句原文', async () => {
    vi.mocked(sniffVideoMeta).mockResolvedValue({
      seconds: 5,
      width: 854,
      height: 480,
    });
    render(
      <VideoWorkbench
        tool={TOOL}
        models={[KLING_O1] as never}
        activeSlug="kling-o1-edit"
      />
    );
    await selectFile(new File(['x'], 'clip.mp4', { type: 'video/mp4' }));
    await waitFor(() =>
      expect(
        screen.getByText(
          'Resolution too low (854×480). Each side must be at least 720px.'
        )
      ).toBeTruthy()
    );
    expect(uploadMediaCalls()).toHaveLength(0);
    expect(document.querySelector('video[src]')).toBeNull();
  });
});

describe('本地探测超时(LQW-171):挂住的本地探测按超时放行,远端探测仍能拒收超限片', () => {
  it(
    '本地探测(<video> + 字节嗅探)都挂住:~5s 硬超时后放行,发 1 次 upload-media;随后远端探测量出超限 → 槽位清空并报拒收句',
    async () => {
      vi.mocked(sniffVideoMeta).mockImplementation((url: unknown) => {
        // 本地 blob URL 探测永不 settle(模拟挂住);远端 R2 地址探测量出超限片。
        if (String(url).startsWith('blob:')) return new Promise(() => {});
        return Promise.resolve({ seconds: 10.2, width: 854, height: 480 });
      });
      render(
        <VideoWorkbench
          tool={TOOL}
          models={[GROK] as never}
          activeSlug="grok-imagine-edit"
        />
      );
      await selectFile(new File(['x'], 'clip.mp4', { type: 'video/mp4' }));
      // 本地探测期间(选中文件到上传发出之间那段)槽位不是空白不动 ——
      // videoUpload 空态框此时已换成 uploadingKey 驱动的处理中文案。
      expect(
        screen.getByText('Uploading…', { selector: 'p' })
      ).toBeTruthy();
      // 本地探测挂住:~5s 硬超时到点后按「探不出」处理放行,发 1 次 upload-media
      // (不是零次——本地探不出退回今天的先传后探,与「本地探不出」那组用例同一条纪律)。
      await waitFor(() => expect(uploadMediaCalls()).toHaveLength(1), {
        timeout: 8000,
      });
      // 远端探测(预算 ~20s,不跟着本地那道缩短)量出 10.2s 超限:槽位清空、拒收句原文。
      await waitFor(
        () =>
          expect(
            screen.getByText(
              'This video is 10.2s — pick one that is 8s or shorter.'
            )
          ).toBeTruthy(),
        { timeout: 8000 }
      );
      expect(document.querySelector('video[src]')).toBeNull();
      expect(uploadMediaCalls()).toHaveLength(1);
    },
    15000
  );
});

describe('本地探不出:退回今天的先传后探', () => {
  it('<video> 与字节嗅探两条路都探不出:仍发 1 次 upload-media,结局按远端探测(同样探不出 → 放行落槽)', async () => {
    // 字节嗅探两次都探不出(本地 blob 一次、远端地址一次)。
    vi.mocked(sniffVideoMeta).mockResolvedValue(null);
    /*
     * <video preload=metadata> 那条路在 jsdom 里不跑媒体管线,天然探不出
     * (loadedmetadata 永不触发,今天靠 8s setTimeout 兜底)——这里给
     * HTMLMediaElement.prototype.src 打个桩,赋值时立即同步派发一次
     * loadedmetadata(jsdom 的 video.duration 恒为 NaN,判定同样是「探不出」),
     * 不必真等 8 秒。
     */
    const originalSrc = Object.getOwnPropertyDescriptor(
      HTMLMediaElement.prototype,
      'src'
    );
    Object.defineProperty(HTMLMediaElement.prototype, 'src', {
      configurable: true,
      set(this: HTMLMediaElement) {
        queueMicrotask(() =>
          this.dispatchEvent(new Event('loadedmetadata'))
        );
      },
      get() {
        return '';
      },
    });
    try {
      render(
        <VideoWorkbench
          tool={TOOL}
          models={[GROK] as never}
          activeSlug="grok-imagine-edit"
        />
      );
      await selectFile(new File(['x'], 'clip.mp4', { type: 'video/mp4' }));
      await waitFor(() => expect(uploadMediaCalls()).toHaveLength(1));
      await waitFor(() =>
        expect(document.querySelector('video[src]')?.getAttribute('src')).toBe(
          'https://media.example.com/uploads/clip.mp4'
        )
      );
      expect(uploadMediaCalls()).toHaveLength(1);
      expect(screen.queryByText(/pick one that is/)).toBeNull();
    } finally {
      if (originalSrc) {
        Object.defineProperty(HTMLMediaElement.prototype, 'src', originalSrc);
      }
    }
  });
});
