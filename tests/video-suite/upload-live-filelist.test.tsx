// @vitest-environment jsdom

/**
 * LQW-169:LQW-166「先判后传」上线后,合规视频从槽内直传静默失败。
 *
 * 根因是真实浏览器的时序:文件框 onChange 同步把 `event.target.value` 清成空串
 * (同一个文件连选两次也要触发 change),浏览器随之把**同一只** FileList 清空;
 * 而 onUploadFiles 要等 probeVideoMeta 的 .then 才把 `files` 交给 uploadMedia,
 * 那时 `files[0]` 已是 undefined → uploadMedia 静默 return null,零次
 * upload-media、槽位空、无报错。
 *
 * 此前的 preflight 用例用 `fireEvent.change(input, { target: { files: [file] } })`
 * 把 files 钉成一只普通数组,清 value 不影响它,于是把这个坑整个绕过去了
 * (同类盲区见 docs/engineering-notes/mocked-component-hides-its-own-defect.md)。
 * 这里给真实 `<input type=file>` 装上浏览器同款的实时语义:`files` 恒返回同一只
 * 列表对象,`value = ''` 之后它的 length 变 0、下标取不到文件。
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
import { EDIT_VIDEO_MODEL_DECOR } from '@/shared/blocks/image-suite/video-decor';
import { videoToolBySlug } from '@/shared/blocks/video-suite/data';
import { sniffVideoMeta } from '@/shared/lib/video-duration';

vi.mock('@/core/i18n/navigation', () => ({
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock('@/shared/contexts/app', () => ({
  useAppContext: () => ({
    user: { id: 'lqw-169-test-user' },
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

const EDIT_TOOL = videoToolBySlug('modify-video')!;
const MOTION_TOOL = videoToolBySlug('motion-sync')!;

function editModel(slug: string, credits: number) {
  return {
    ...EDIT_VIDEO_MODEL_DECOR[slug],
    slug,
    name: slug,
    credits,
    unit: 'second',
  };
}

const GROK = editModel('grok-imagine-edit', 89);
const KLING_O1 = editModel('kling-o1-edit', 195);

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

const UPLOADED_URL = 'https://media.example.com/uploads/lqw-169-clip.mp4';
const UPLOADED_IMAGE_URL = 'https://media.example.com/uploads/lqw-169-img.png';
const IMAGE_URL = 'https://media.example.com/test/crane.png';
const OLD_VIDEO_URL = 'https://media.example.com/test/pumpitup.mp4';

const fetchMock = vi.fn();

const callsTo = (path: string) =>
  fetchMock.mock.calls.filter(([url]) => String(url).includes(path));
const uploadMediaCalls = () => callsTo('/api/storage/upload-media');
const uploadImageCalls = () => callsTo('/api/storage/upload-image');

/**
 * 浏览器同款的实时 FileList:同一只对象,内容跟着 input 的选中状态走。
 * `value = ''` 清空选中 → length 0、`[0]` 是 undefined、迭代为空。
 */
function armLiveFiles(input: HTMLInputElement, file: File) {
  const state = { files: [file] as File[] };
  const target = {
    get length() {
      return state.files.length;
    },
    item(index: number) {
      return state.files[index] ?? null;
    },
    *[Symbol.iterator]() {
      yield* state.files;
    },
  };
  const live = new Proxy(target, {
    get(obj, prop, receiver) {
      if (typeof prop === 'string' && /^\d+$/.test(prop)) {
        return state.files[Number(prop)];
      }
      return Reflect.get(obj, prop, receiver);
    },
  }) as unknown as FileList;
  Object.defineProperty(input, 'files', {
    configurable: true,
    get: () => live,
  });
  Object.defineProperty(input, 'value', {
    configurable: true,
    get: () => (state.files.length ? `C:\\fakepath\\${state.files[0].name}` : ''),
    set: (next: string) => {
      if (next === '') state.files = [];
    },
  });
}

/** 真实 input 上装好实时 files,再派发一次真实 change(不经 target 注入)。 */
const pickFileLive = async (input: HTMLInputElement, file: File) => {
  armLiveFiles(input, file);
  await act(async () => {
    fireEvent.change(input);
  });
};

const videoFile = (name = 'clip.mp4') =>
  new File(['x'], name, { type: 'video/mp4' });

const editSourceInput = () => {
  const input = document.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) throw new Error('no file input');
  return input;
};

/** Motion Sync 参考片槽(已有片)的隐藏 input:Upload / Replace 共用同一只。 */
const motionReferenceInput = async () => {
  const button = await screen.findByRole('button', { name: 'Upload' });
  const input = button.parentElement!.parentElement!.querySelector(
    'input[type=file]'
  ) as HTMLInputElement | null;
  if (!input) throw new Error('no reference slot file input');
  return input;
};

beforeEach(() => {
  window.localStorage.clear();
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: unknown) => {
    if (String(url).includes('/api/storage/upload-media')) {
      return {
        ok: true,
        json: async () => ({ code: 0, data: { url: UPLOADED_URL } }),
      };
    }
    if (String(url).includes('/api/storage/upload-image')) {
      return {
        ok: true,
        json: async () => ({ code: 0, data: { urls: [UPLOADED_IMAGE_URL] } }),
      };
    }
    return { ok: false, json: async () => ({}) };
  });
  vi.stubGlobal('fetch', fetchMock);
  window.history.replaceState = vi.fn();
  URL.createObjectURL = vi.fn(() => 'blob:lqw-169-preview');
  URL.revokeObjectURL = vi.fn();
  vi.mocked(sniffVideoMeta).mockReset();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const noGenerationSubmitted = () =>
  expect(
    fetchMock.mock.calls.some(([input]) =>
      String(input).startsWith('/api/forms/creations/')
    )
  ).toBe(false);

describe('videoUpload 直传(实时 FileList 时序)', () => {
  it('Grok · 6s 合规片:清 value 之后仍发 1 次 upload-media 并落槽', async () => {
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
    const input = editSourceInput();
    await pickFileLive(input, videoFile());
    // 真实时序:onChange 已经把 value 清掉,实时列表此刻是空的。
    expect(input.files?.length).toBe(0);
    await waitFor(() => expect(uploadMediaCalls()).toHaveLength(1));
    await waitFor(() =>
      expect(document.querySelector('video[src]')?.getAttribute('src')).toBe(
        UPLOADED_URL
      )
    );
    expect(screen.queryByText(/pick one that is/)).toBeNull();
    noGenerationSubmitted();
  });

  it('Kling O1 · 1280×720 / 5s 合规片:清 value 之后仍发 1 次 upload-media 并落槽', async () => {
    vi.mocked(sniffVideoMeta).mockResolvedValue({
      seconds: 5,
      width: 1280,
      height: 720,
    });
    render(
      <VideoWorkbench
        tool={EDIT_TOOL}
        models={[KLING_O1] as never}
        activeSlug="kling-o1-edit"
      />
    );
    await pickFileLive(editSourceInput(), videoFile());
    await waitFor(() => expect(uploadMediaCalls()).toHaveLength(1));
    await waitFor(() =>
      expect(document.querySelector('video[src]')?.getAttribute('src')).toBe(
        UPLOADED_URL
      )
    );
    expect(screen.queryByText(/Resolution too/)).toBeNull();
    noGenerationSubmitted();
  });

  it('Grok · 10.2s 超限片:仍零次 upload-media,拒收句不变', async () => {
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
    await pickFileLive(editSourceInput(), videoFile());
    await waitFor(() =>
      expect(
        screen.getByText('This video is 10.2s — pick one that is 8s or shorter.')
      ).toBeTruthy()
    );
    expect(uploadMediaCalls()).toHaveLength(0);
    expect(document.querySelector('video[src]')).toBeNull();
  });

  it('Kling O1 · 超 60MB 的片:体积闸零次 upload-media,也不探元数据', async () => {
    const big = videoFile('big.mp4');
    Object.defineProperty(big, 'size', { value: 150 * 1024 * 1024 });
    render(
      <VideoWorkbench
        tool={EDIT_TOOL}
        models={[KLING_O1] as never}
        activeSlug="kling-o1-edit"
      />
    );
    await pickFileLive(editSourceInput(), big);
    await waitFor(() =>
      expect(document.body.textContent ?? '').toMatch(/60\s?MB/)
    );
    expect(uploadMediaCalls()).toHaveLength(0);
    expect(vi.mocked(sniffVideoMeta)).not.toHaveBeenCalled();
  });
});

describe('pickerUpload 替换(Motion Sync 参考片槽「已有片 → Replace」)', () => {
  beforeEach(() => {
    saveVideoDraft('motion-sync', {
      input: { imageUrl: IMAGE_URL, videoUrl: OLD_VIDEO_URL },
    });
  });

  it('10s / 720×1280 合规片:清 value 之后仍发 1 次 upload-media,换成新地址', async () => {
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
    await pickFileLive(await motionReferenceInput(), videoFile());
    await waitFor(() => expect(uploadMediaCalls()).toHaveLength(1));
    await waitFor(() =>
      expect(
        Array.from(document.querySelectorAll('video[src]')).some(
          (node) => node.getAttribute('src') === UPLOADED_URL
        )
      ).toBe(true)
    );
    expect(screen.queryByText(/too long|too short|out of range/)).toBeNull();
    noGenerationSubmitted();
  });

  it('35s 超限片:仍零次 upload-media,落回空态,拒收句不变', async () => {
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
    await pickFileLive(await motionReferenceInput(), videoFile());
    await waitFor(() =>
      expect(
        screen.getByText('Video too long. Maximum: 30s, your video: 35s.')
      ).toBeTruthy()
    );
    expect(uploadMediaCalls()).toHaveLength(0);
  });

  it('不带闸的图片槽(角色图 Replace):清 value 之后照常走 upload-image', async () => {
    // 草稿里那段旧参考片挂载时会被探一次元数据,给个合规值。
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
    const inputs = Array.from(
      document.querySelectorAll<HTMLInputElement>('input[type=file]')
    ).filter((node) => node.accept.includes('image'));
    expect(inputs.length).toBeGreaterThan(0);
    await pickFileLive(
      inputs[0],
      new File(['x'], 'face.png', { type: 'image/png' })
    );
    await waitFor(() => expect(uploadImageCalls()).toHaveLength(1));
    expect(uploadMediaCalls()).toHaveLength(0);
  });
});
