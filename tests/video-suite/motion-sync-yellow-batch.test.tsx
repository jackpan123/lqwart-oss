// @vitest-environment jsdom

/**
 * LQW-91:Motion Sync 账本四条 🟡(2-5 / 3-3 / 3-4 / 6-5)+ 图片槽上传旁路修复。
 *
 * ① motion 主体槽有货态 hover 三颗 Expand preview / Replace / Remove;参考片槽四颗
 *    Expand preview / Upload / History / Remove;lip-sync 图片主体仍四颗、
 *    kling-lipsync-v1 视频主体仍三颗;
 * ② Record Video 面板 720 宽,Record Voiceover 仍 494;
 * ③ 图片经 pickerUpload 直传打 /api/storage/upload-image,音频仍打 upload-media;
 * ④ kling-2-6-motion 只放参考片、秒数探出后出 ✦(每秒价 × ceil 秒数)且灰;
 *    kling-v3-motion 同态同样出价(LQW-120 扩到四条,见 motion-sync-price-half-state)。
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

vi.mock('@/core/i18n/navigation', () => ({
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock('@/shared/contexts/app', () => ({
  useAppContext: () => ({
    user: { id: 'motion-yellow-test-user' },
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

// 参考片 Pumpitup Dance 的真实时长。
vi.mock('@/shared/lib/video-duration', () => ({
  sniffVideoMeta: vi.fn(async () => ({
    seconds: 11.733,
    width: 720,
    height: 1280,
  })),
}));

const { VideoWorkbench } = await import(
  '@/shared/blocks/video-suite/workbench'
);

const POOL_BASE = {
  tagline: 'x',
  durations: [] as number[],
  resolutions: [] as string[],
  t2vAspectRatios: [] as string[],
  audio: false,
  order: 0,
};

const KLING_V3_MOTION = {
  ...POOL_BASE,
  slug: 'kling-v3-motion',
  name: 'Kling 3.0',
  credits: 195,
  unit: 'second',
  routeSlug: 'kling-v3',
  pro: { slug: 'kling-v3-motion-pro', credits: 248, unit: 'second' },
};

const KLING_26_MOTION = {
  ...POOL_BASE,
  slug: 'kling-2-6-motion',
  name: 'Kling 2.6',
  credits: 107,
  unit: 'second',
  routeSlug: 'kling2-6',
  order: 1,
  pro: { slug: 'kling-2-6-motion-pro', credits: 170, unit: 'second' },
};

const KLING_AVATAR = {
  ...POOL_BASE,
  slug: 'kling-avatar',
  name: 'Kling Avatar',
  credits: 672,
  unit: 'job',
  routeSlug: 'kling-avatar',
};

const KLING_LIPSYNC_V1 = {
  ...POOL_BASE,
  slug: 'kling-lipsync-v1',
  name: 'Kling Lipsync V1',
  credits: 100,
  unit: 'job',
  routeSlug: 'kling-lipsync-v1',
  order: 1,
};

const MOTION_TOOL = videoToolBySlug('motion-sync')!;
const LIP_TOOL = videoToolBySlug('lip-sync')!;

const IMAGE_URL = 'https://media.example.com/test/crane.png';
const VIDEO_URL = 'https://media.example.com/test/pumpitup.mp4';
const AUDIO_URL = 'https://media.example.com/test/voice.mp3';
const UPLOADED_IMAGE_URL = 'https://media.example.com/test/uploaded.png';

const fetchMock = vi.fn();

const generateButton = () =>
  screen
    .getAllByRole('button')
    .find((node) =>
      node.textContent?.includes('Generate')
    )! as HTMLButtonElement;

/** 各有货槽 hover 钮排(按 DOM 序:主体槽在前、参考片槽在后)。 */
function hoverBars(): HTMLElement[] {
  return screen
    .queryAllByRole('button', { name: 'Remove' })
    .map((button) => button.parentElement!);
}

const labelsOf = (bar: HTMLElement | undefined) =>
  Array.from(bar?.querySelectorAll('button') ?? []).map(
    (button) => button.getAttribute('aria-label') ?? ''
  );

beforeEach(() => {
  window.localStorage.clear();
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: string) => {
    if (String(url).includes('/api/storage/upload-image')) {
      return {
        ok: true,
        json: async () => ({ data: { urls: [UPLOADED_IMAGE_URL] } }),
      };
    }
    if (String(url).includes('/api/storage/upload-media')) {
      return {
        ok: true,
        json: async () => ({ data: { url: 'https://media.example.com/x.mp3' } }),
      };
    }
    return { ok: false, json: async () => ({}) };
  });
  vi.stubGlobal('fetch', fetchMock);
  window.history.replaceState = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Motion Sync 有货态 hover 钮集(账本 2-5 / 3-4)', () => {
  it('主体槽三颗 Expand preview / Replace / Remove;参考片槽四颗', async () => {
    saveVideoDraft('motion-sync', {
      input: { imageUrl: IMAGE_URL, videoUrl: VIDEO_URL },
    });
    render(
      <VideoWorkbench
        tool={MOTION_TOOL}
        models={[KLING_V3_MOTION, KLING_26_MOTION] as never}
        activeSlug="kling-2-6-motion"
      />
    );
    await waitFor(() => expect(hoverBars()).toHaveLength(2));
    const [subject, reference] = hoverBars();
    expect(labelsOf(subject)).toEqual(['Expand preview', 'Replace', 'Remove']);
    expect(labelsOf(reference)).toEqual([
      'Expand preview',
      'Upload',
      'History',
      'Remove',
    ]);
  });

  it('Replace 点的就是主体槽的隐藏 image input', async () => {
    saveVideoDraft('motion-sync', { input: { imageUrl: IMAGE_URL } });
    render(
      <VideoWorkbench
        tool={MOTION_TOOL}
        models={[KLING_26_MOTION] as never}
        activeSlug="kling-2-6-motion"
      />
    );
    const replace = await screen.findByRole('button', { name: 'Replace' });
    const input = replace.parentElement!.parentElement!.querySelector(
      'input[type=file]'
    ) as HTMLInputElement;
    expect(input.accept).toContain('image');
    const click = vi.spyOn(input, 'click').mockImplementation(() => {});
    fireEvent.click(replace);
    expect(click).toHaveBeenCalledTimes(1);
  });

  it('lip-sync 图片主体仍四颗;kling-lipsync-v1 视频主体仍三颗', async () => {
    saveVideoDraft('lip-sync', { input: { imageUrl: IMAGE_URL } });
    const { unmount } = render(
      <VideoWorkbench
        tool={LIP_TOOL}
        models={[KLING_AVATAR, KLING_LIPSYNC_V1] as never}
        activeSlug="kling-avatar"
      />
    );
    const expand = await screen.findByRole('button', {
      name: 'Expand preview',
    });
    const bar = expand.parentElement!;
    expect(
      Array.from(bar.querySelectorAll('button')).map((b) =>
        b.getAttribute('aria-label')
      )
    ).toEqual(['Expand preview', 'Upload', 'History', 'Remove']);
    unmount();

    window.localStorage.clear();
    saveVideoDraft('lip-sync', { input: { videoUrl: VIDEO_URL } });
    render(
      <VideoWorkbench
        tool={LIP_TOOL}
        models={[KLING_AVATAR, KLING_LIPSYNC_V1] as never}
        activeSlug="kling-lipsync-v1"
      />
    );
    const video = await waitFor(() => {
      const node = document.querySelector('video[controls]');
      expect(node).toBeTruthy();
      return node!;
    });
    const labels = Array.from(
      video.parentElement!.querySelectorAll('div.absolute button')
    ).map((b) => b.getAttribute('aria-label'));
    expect(labels).toEqual(['Upload', 'History', 'Remove']);
  });
});

describe('录制弹框宽度(账本 3-3 / lip-sync 4-6)', () => {
  it('Record Video 720,Record Voiceover 仍 494', () => {
    const { unmount } = render(
      <VideoWorkbench
        tool={MOTION_TOOL}
        models={[KLING_26_MOTION] as never}
        activeSlug="kling-2-6-motion"
      />
    );
    fireEvent.click(screen.getByText('Record video').closest('button')!);
    const videoPanel = screen
      .getByText('Record Video')
      .closest('div[style]') as HTMLElement;
    expect(videoPanel.style.maxWidth).toBe('720px');
    unmount();

    render(
      <VideoWorkbench
        tool={LIP_TOOL}
        models={[KLING_AVATAR] as never}
        activeSlug="kling-avatar"
      />
    );
    fireEvent.click(screen.getByText('Record Audio').closest('button')!);
    const voicePanel = screen
      .getByText('Record Voiceover')
      .closest('div[style]') as HTMLElement;
    expect(voicePanel.style.maxWidth).toBe('494px');
  });
});

describe('pickerUpload 直传按类型分流', () => {
  it('图片走 upload-image 并换图;音频仍走 upload-media', async () => {
    saveVideoDraft('lip-sync', {
      input: { imageUrl: IMAGE_URL, audioUrl: AUDIO_URL },
    });
    render(
      <VideoWorkbench
        tool={LIP_TOOL}
        models={[KLING_AVATAR] as never}
        activeSlug="kling-avatar"
      />
    );
    await screen.findByRole('button', { name: 'Expand preview' });
    const imageInput = document.querySelector(
      'input[type=file][accept="image/*"]'
    ) as HTMLInputElement;
    const png = new File([new Uint8Array([137, 80, 78, 71])], 'a.png', {
      type: 'image/png',
    });
    await act(async () => {
      fireEvent.change(imageInput, { target: { files: [png] } });
    });
    await waitFor(() =>
      expect(
        document
          .querySelector(`img[alt="Selected reference"]`)
          ?.getAttribute('src')
      ).toContain('uploaded.png')
    );
    const urls = fetchMock.mock.calls.map(([url]) => String(url));
    expect(urls).toContain('/api/storage/upload-image');
    expect(urls).not.toContain('/api/storage/upload-media');

    const audioInput = document.querySelector(
      'input[type=file][accept^="audio"]'
    ) as HTMLInputElement;
    expect(audioInput).toBeTruthy();
    const mp3 = new File([new Uint8Array([1, 2, 3])], 'a.mp3', {
      type: 'audio/mpeg',
    });
    await act(async () => {
      fireEvent.change(audioInput, { target: { files: [mp3] } });
    });
    await waitFor(() =>
      expect(fetchMock.mock.calls.map(([url]) => String(url))).toContain(
        '/api/storage/upload-media'
      )
    );
  });
});

describe('半态价签(账本 6-5)', () => {
  it('kling-2-6-motion 只放参考片:出 107 × 12 = 1284、仍灰、钮下无提示', async () => {
    saveVideoDraft('motion-sync', { input: { videoUrl: VIDEO_URL } });
    render(
      <VideoWorkbench
        tool={MOTION_TOOL}
        models={[KLING_V3_MOTION, KLING_26_MOTION] as never}
        activeSlug="kling-2-6-motion"
      />
    );
    await waitFor(() => expect(generateButton().textContent).toContain('1284'));
    expect(generateButton().disabled).toBe(true);
    expect(screen.queryByText(/to continue\./)).toBeNull();
  });

  it('kling-2-6-motion 只放主体:仍无数字', async () => {
    saveVideoDraft('motion-sync', { input: { imageUrl: IMAGE_URL } });
    render(
      <VideoWorkbench
        tool={MOTION_TOOL}
        models={[KLING_26_MOTION] as never}
        activeSlug="kling-2-6-motion"
      />
    );
    await screen.findByRole('button', { name: 'Replace' });
    expect(generateButton().textContent).not.toMatch(/\d/);
    expect(generateButton().disabled).toBe(true);
  });

  it('kling-v3-motion 只放参考片:秒数探出后出 195 × 12 = 2340、仍灰(LQW-120)', async () => {
    saveVideoDraft('motion-sync', { input: { videoUrl: VIDEO_URL } });
    render(
      <VideoWorkbench
        tool={MOTION_TOOL}
        models={[KLING_V3_MOTION, KLING_26_MOTION] as never}
        activeSlug="kling-v3-motion"
      />
    );
    await waitFor(() => expect(generateButton().textContent).toContain('2340'));
    expect(generateButton().disabled).toBe(true);
  });
});
