// @vitest-environment jsdom

/**
 * LQW-63:Motion Sync 的 Record video 录完 Confirm 要真能落槽。
 *
 * ① Chrome 录 mp4 回报 `video/mp4;codecs=avc1,opus`,交出去的 File 只带分号前
 *    的基础类型(upload-media 白名单按裸类型精确比对);
 * ② 上传被拒时弹框不关,后端 message 画在弹框红字区;删掉重录时清掉。
 */
import type { ReactNode } from 'react';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { videoToolBySlug } from '@/shared/blocks/video-suite/data';
import { VideoRecordDialog } from '@/shared/blocks/video-suite/record-dialogs';

vi.mock('@/core/i18n/navigation', () => ({
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock('@/shared/contexts/app', () => ({
  useAppContext: () => ({
    user: { id: 'record-video-test-user' },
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

const { VideoWorkbench } = await import(
  '@/shared/blocks/video-suite/workbench'
);

const RECORDED_MIME = 'video/mp4;codecs=avc1,opus';

/** 最小 MediaRecorder 桩:stop 时依次发 ondataavailable 与 onstop。 */
class FakeMediaRecorder {
  static isTypeSupported = vi.fn(() => true);
  mimeType = RECORDED_MIME;
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  start() {}
  stop() {
    this.ondataavailable?.({
      data: new Blob(['fake-mp4-bytes'], { type: RECORDED_MIME }),
    });
    this.onstop?.();
  }
}

let now = 1_000_000;
const fetchMock = vi.fn();

beforeEach(() => {
  now = 1_000_000;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  vi.stubGlobal('MediaRecorder', FakeMediaRecorder);
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: {
      getUserMedia: vi.fn(async () => ({ getTracks: () => [] })),
    },
  });
  URL.createObjectURL = vi.fn(() => 'blob:recorded');
  URL.revokeObjectURL = vi.fn();
  window.localStorage.clear();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  window.history.replaceState = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** 授权 → 开录 → 过 5 秒 → 停。 */
async function recordFiveSeconds() {
  fireEvent.click(screen.getByRole('button', { name: 'Request Permission' }));
  const start = await screen.findByRole('button', { name: 'Start recording' });
  fireEvent.click(start);
  now += 5_000;
  act(() => {
    fireEvent.click(screen.getByRole('button', { name: 'Stop recording' }));
  });
  await screen.findByRole('button', { name: 'Delete recording' });
}

const confirmButton = () =>
  screen
    .getAllByRole('button')
    .find((node) => node.textContent?.trim() === 'Confirm') as HTMLButtonElement;

describe('VideoRecordDialog 交出的 File 类型', () => {
  it('带 codecs 参数的 mimeType 只保留基础类型 video/mp4', async () => {
    const onConfirm = vi.fn();
    render(
      <VideoRecordDialog
        min={3}
        max={30}
        busy={false}
        onClose={vi.fn()}
        onConfirm={onConfirm}
      />
    );
    await recordFiveSeconds();
    fireEvent.click(confirmButton());
    expect(onConfirm).toHaveBeenCalledTimes(1);
    const file = onConfirm.mock.calls[0][0] as File;
    expect(file.type).toBe('video/mp4');
    expect(file.name).toBe('motion-reference.mp4');
  });

  it('上传报错只在 Confirm 之后显示,删掉这条时清掉', async () => {
    const onClear = vi.fn();
    const { rerender } = render(
      <VideoRecordDialog
        min={3}
        max={30}
        busy={false}
        onClose={vi.fn()}
        onConfirm={vi.fn()}
        uploadError="stale slot error"
        onClearUploadError={onClear}
      />
    );
    await recordFiveSeconds();
    expect(screen.queryByText('stale slot error')).toBeNull();
    fireEvent.click(confirmButton());
    expect(screen.getByText('stale slot error')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Delete recording' }));
    expect(onClear).toHaveBeenCalled();
    rerender(
      <VideoRecordDialog
        min={3}
        max={30}
        busy={false}
        onClose={vi.fn()}
        onConfirm={vi.fn()}
        uploadError={null}
        onClearUploadError={onClear}
      />
    );
    expect(screen.queryByText('stale slot error')).toBeNull();
  });
});

describe('Motion Sync 录像上传失败看得见', () => {
  it('upload-media 拒收时弹框不关,后端 message 显示在弹框里', async () => {
    const uploads: { type: string; name: string }[] = [];
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (String(url).includes('/api/storage/upload-media')) {
        const file = (init?.body as FormData).get('file') as File;
        uploads.push({ type: file.type, name: file.name });
        return {
          ok: true,
          json: async () => ({
            code: -1,
            message: 'Unsupported media type: probe/test',
          }),
        };
      }
      return { ok: false, json: async () => ({}) };
    });
    render(
      <VideoWorkbench
        tool={videoToolBySlug('motion-sync')!}
        models={
          [
            {
              slug: 'kling-2-6-motion',
              name: 'Kling 2.6',
              tagline: 'x',
              credits: 107,
              unit: 'second',
              routeSlug: 'kling2-6',
              durations: [],
              resolutions: [],
              t2vAspectRatios: [],
              audio: false,
              order: 0,
            },
          ] as never
        }
        activeSlug="kling-2-6-motion"
      />
    );
    fireEvent.click(screen.getByText('Record video').closest('button')!);
    await recordFiveSeconds();
    fireEvent.click(confirmButton());
    // 弹框仍在,且报错画在弹框里(不只是背后那个槽的灰字行)。
    await waitFor(() => {
      const dialog = screen
        .getByText('Record Video')
        .closest('div[style]') as HTMLElement;
      expect(
        within(dialog).getByText('Unsupported media type: probe/test')
      ).toBeTruthy();
    });
    expect(uploads).toEqual([
      { type: 'video/mp4', name: 'motion-reference.mp4' },
    ]);
  });
});
