// @vitest-environment jsdom

/**
 * Text to Video 参考区门控(LQW-67):面上承诺 = 真送得到供应商。
 *
 * t2v 池里,主条与影子条都没有目录下发 `referenceVideo`(在线参考图通道)的
 * 模型,参考区整块不摆(标题与 Expand 交给 prompt,LTX 2.5 面同形);有通道的
 * 模型照摆,张数取 `referenceVideo.maxImages`。Edit Video / Reference Video /
 * Frame to Video 的参考区与帧格不受影响。
 *
 * 面板级:Seedance 2.0 放一张参考图后切到 Kling 3.0 Omni,残留在 refLists 里的
 * 图不进提交体,也不出 `Choose a model with reference video support` 报错。
 */
import type { ReactNode } from 'react';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  VIDEO_MODEL_DECOR,
  type VideoModelDecor,
} from '@/shared/blocks/image-suite/video-decor';
import { videoToolBySlug } from '@/shared/blocks/video-suite/data';
import {
  resolveVideoFields,
  type ResolvableDecor,
} from '@/shared/blocks/video-suite/model-fields';
import type { VideoField } from '@/shared/blocks/video-suite/types';

vi.mock('@/core/i18n/navigation', () => ({
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock('@/shared/contexts/app', () => ({
  useAppContext: () => ({
    user: { id: 'lqw-67-test-user' },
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

// 模型弹框:渲染一颗直切 Kling 3.0 Omni 的钮(真弹框的交互不在本票范围)。
vi.mock('@/shared/blocks/image-suite/model-selector', () => ({
  ModelSelector: ({ onSelect }: { onSelect: (slug: string) => void }) => (
    <button type="button" onClick={() => onSelect('kling-3-omni-video')}>
      mock-select-kling
    </button>
  ),
}));

vi.mock('@/shared/blocks/image-suite/suite-dock', () => ({
  SuiteDock: () => null,
}));

vi.mock('@/shared/blocks/image-suite/image-history-dialog', () => ({
  ImageHistoryDialog: () => null,
}));

// 参考面板:开着时给一颗「选一张图」的钮。
vi.mock('@/shared/blocks/image-suite/reference-picker-panel', () => ({
  ReferencePickerPanel: ({
    open,
    onPickImage,
  }: {
    open: boolean;
    onPickImage: (src: string) => void;
  }) =>
    open ? (
      <button
        type="button"
        onClick={() => onPickImage('https://media.example.com/test/crane.png')}
      >
        mock-pick-image
      </button>
    ) : null,
}));

vi.mock('@/shared/blocks/image-suite/generation-cell', () => ({
  FailedGenerationCell: () => null,
  LiveGenerationCell: () => null,
}));

const CHANNEL = { maxImages: 9, resolutions: ['480p', '720p'] as const };

function decorOf(slug: string): VideoModelDecor {
  const decor = VIDEO_MODEL_DECOR[slug];
  if (!decor) throw new Error(`no decor ${slug}`);
  return decor;
}

function fieldsFor(
  toolSlug: string,
  model: ResolvableDecor
): VideoField[] {
  const tool = videoToolBySlug(toolSlug);
  if (!tool) throw new Error(`no tool ${toolSlug}`);
  return resolveVideoFields(tool, '', model);
}

const referenceOf = (fields: VideoField[]) =>
  fields.find((field) => field.kind === 'reference');

describe('Text to Video 参考区门控(纯函数)', () => {
  it('t2v 池、无 referenceVideo → 不摆参考区,prompt 接过标题与 Expand', () => {
    const fields = fieldsFor('create-video', {
      ...decorOf('kling-3-omni-video'),
      slug: 'kling-3-omni-video',
    });
    expect(referenceOf(fields)).toBeUndefined();
    expect(fields.find((field) => field.kind === 'prompt')).toMatchObject({
      title: 'Describe your video',
      maximizable: true,
    });
  });

  it('seedance-2.0 有 referenceVideo → 参考区在', () => {
    const fields = fieldsFor('create-video', {
      ...decorOf('seedance-2.0'),
      slug: 'seedance-2.0',
      referenceVideo: { ...CHANNEL, resolutions: [...CHANNEL.resolutions] },
    });
    expect(referenceOf(fields)).toBeDefined();
  });

  it('只有影子档有 referenceVideo → 参考区仍在', () => {
    const fields = fieldsFor('create-video', {
      ...decorOf('veo-3.1'),
      slug: 'veo-3.1',
      pro: {
        referenceVideo: { ...CHANNEL, resolutions: [...CHANNEL.resolutions] },
      },
    });
    expect(referenceOf(fields)).toBeDefined();
  });

  it('MiniMax H3 Max Turbo 即使有通道也静态无参考区', () => {
    const fields = fieldsFor('create-video', {
      ...decorOf('minimax-h3-max-turbo'),
      slug: 'minimax-h3-max-turbo',
      referenceVideo: { ...CHANNEL, resolutions: [...CHANNEL.resolutions] },
    });
    expect(referenceOf(fields)).toBeUndefined();
  });

  it('Gemini Omni 1.1 Flash 的限制句是设计稿那句', () => {
    const fields = fieldsFor('create-video', {
      ...decorOf('gemini-omni-flash-1.1'),
      slug: 'gemini-omni-flash-1.1',
      referenceVideo: { ...CHANNEL, resolutions: [...CHANNEL.resolutions] },
    });
    expect(referenceOf(fields)).toMatchObject({
      hint: 'JPEG/PNG/WEBP, 20 MB max',
    });
  });

  it('Edit Video 池(video.edit)无 referenceVideo → 参考区不受门控', () => {
    const tool = videoToolBySlug('modify-video');
    if (!tool) throw new Error('no modify-video');
    const hasRefBase = tool.fields.some((field) => field.kind === 'reference');
    const fields = resolveVideoFields(tool, '', {
      ...decorOf('kling-3-omni-video'),
      slug: 'kling-3-omni-video',
    });
    expect(fields.some((field) => field.kind === 'reference')).toBe(
      hasRefBase
    );
  });

  it('Frame to Video(video.i2v)不受门控:帧格仍在', () => {
    const fields = fieldsFor('animate-video', {
      ...decorOf('kling-3-omni-video'),
      slug: 'kling-3-omni-video',
    });
    expect(fields.some((field) => field.kind === 'frameSlots')).toBe(true);
  });
});

const { VideoWorkbench } = await import(
  '@/shared/blocks/video-suite/workbench'
);

const SEEDANCE = {
  ...decorOf('seedance-2.0'),
  slug: 'seedance-2.0',
  name: 'Seedance 2.0',
  credits: 2300,
  unit: 'job',
  referenceVideo: { maxImages: 9, resolutions: ['480p', '720p'] },
};

const KLING = {
  ...decorOf('kling-3-omni-video'),
  slug: 'kling-3-omni-video',
  name: 'Kling 3.0 Omni',
  credits: 885,
  unit: 'job',
};

const fetchMock = vi.fn();

beforeEach(() => {
  Object.defineProperties(Range.prototype, {
    getClientRects: { configurable: true, value: () => [] },
    getBoundingClientRect: {
      configurable: true,
      value: () => new DOMRect(),
    },
  });
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({ ok: false, json: async () => ({}) });
  vi.stubGlobal('fetch', fetchMock);
  window.history.replaceState = vi.fn();
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Text to Video 参考区门控(面板)', () => {
  it('Seedance 2.0 放图后切 Kling 3.0 Omni:参考区消失、提交体不带图、无报错', async () => {
    render(
      <VideoWorkbench
        tool={videoToolBySlug('create-video')!}
        models={[SEEDANCE, KLING] as never}
        activeSlug="seedance-2.0"
      />
    );
    expect(screen.getByRole('button', { name: 'Image' })).toBeTruthy();

    const mediaButton = screen.getByRole('button', { name: 'Image' });
    fireEvent.click(mediaButton!);
    fireEvent.click(
      screen.getByRole('button', { name: /Use as image reference/ })
    );
    fireEvent.click(screen.getByText('mock-pick-image'));
    expect(screen.getAllByTestId('video-ref-thumb')).toHaveLength(1);

    fireEvent.click(screen.getByText('mock-select-kling'));
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Image' })).toBeNull();
    });

    const editor = screen.getAllByRole('textbox')[0];
    editor.querySelector('p')?.append(document.createTextNode('A crane.'));
    fireEvent.input(editor, { inputType: 'insertText', data: 'A crane.' });
    const generate = () =>
      screen.getByRole('button', { name: /^Generate/ }) as HTMLButtonElement;
    await waitFor(() => expect(generate().disabled).toBe(false));
    fireEvent.click(generate());

    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(([input]) =>
          String(input).startsWith('/api/forms/creations/')
        )
      ).toBe(true);
    });
    expect(
      screen.queryByText(/Choose a model with reference video support/)
    ).toBeNull();
    const request = fetchMock.mock.calls.find(([input]) =>
      String(input).startsWith('/api/forms/creations/')
    );
    const body = JSON.parse(
      (request?.[1] as RequestInit | undefined)?.body as string
    ) as { input: Record<string, unknown> };
    expect(body.input).not.toHaveProperty('imageUrls');
    expect(body.input).not.toHaveProperty('visualReferences');
    expect(JSON.stringify(body)).not.toContain('crane.png');
  });
});
