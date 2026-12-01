// @vitest-environment jsdom

/**
 * LQW-61:Extend Video 由单一 Grok 改成模型池(FLUX 3 Video / LTX 2.3 / Grok)。
 *
 * ① 声明:三张字段表逐模型(上传区标题 / 限制句 / 闸、提示词卡有无与必填、
 * ② 闸:FLUX 源片 > 15 s 或 > 50MB 拒收,同一支片 LTX 放行;
 * ③ 价签:FLUX 720p·5s ✦3095 → 1080p ✦3980;LTX 4s ✦640;Grok 自 0106 起按秒
 *    (LQW-196,107 / 秒):默认 6s ✦642,滑到 2s ✦214、10s ✦1070;
 * ④ 提交体:LTX duration 4 + toolParams.extendMode 'end';FLUX duration 5 /
 *    resolution 720p / aspectRatio 16:9 / generateAudio true / prompt 非空;
 *    Grok 2s:duration 2、不带 resolution(端点没有这个参数,输出跟随源片)。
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

import { saveVideoDraft } from '@/shared/blocks/image-suite/creation-memory';
import {
  DEFAULT_EXTEND_VIDEO_MODEL,
  EXTEND_VIDEO_MODEL_DECOR,
} from '@/shared/blocks/image-suite/video-decor';
import { videoToolBySlug } from '@/shared/blocks/video-suite/data';
import {
  resolveVideoFields,
  videoUploadRejection,
} from '@/shared/blocks/video-suite/model-fields';
import type { VideoField } from '@/shared/blocks/video-suite/types';
import {
  FLUX_EXTEND_MAX_BYTES,
  MEDIA_UPLOAD_MAX_MB,
  mediaUploadSizeRejection,
} from '@/shared/lib/upload-limits';

vi.mock('@/core/i18n/navigation', () => ({
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock('@/shared/contexts/app', () => ({
  useAppContext: () => ({
    user: { id: 'lqw-61-test-user' },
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
  ModelSelector: ({ onSelect }: { onSelect: (slug: string) => void }) => (
    <div>
      {['flux-3-video-extend', 'ltx-2.3-extend', 'grok-extend-video'].map(
        (slug) => (
          <button key={slug} type="button" onClick={() => onSelect(slug)}>
            {`mock-select-${slug}`}
          </button>
        )
      )}
    </div>
  ),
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

// 契约源片:09-09 Seedance 2.0 海怪片,1280×720、约 5 秒。
vi.mock('@/shared/lib/video-duration', () => ({
  sniffVideoMeta: vi.fn(async () => ({
    seconds: 5.04,
    width: 1280,
    height: 720,
  })),
}));

const { VideoWorkbench } = await import(
  '@/shared/blocks/video-suite/workbench'
);

const TOOL = videoToolBySlug('extend-video')!;
const VIDEO_URL = 'https://media.example.com/test/sea-monster.mp4';

const fieldsOf = (slug: string): VideoField[] =>
  resolveVideoFields(TOOL, '', { ...EXTEND_VIDEO_MODEL_DECOR[slug], slug });

function fieldOf<K extends VideoField['kind']>(
  slug: string,
  kind: K
): Extract<VideoField, { kind: K }> {
  const field = fieldsOf(slug).find((entry) => entry.kind === kind);
  if (!field) throw new Error(`${slug} has no ${kind}`);
  return field as Extract<VideoField, { kind: K }>;
}

function poolModel(
  slug: string,
  name: string,
  credits: number,
  unit: string,
  creditsByVariant?: Record<string, number>
) {
  return {
    ...EXTEND_VIDEO_MODEL_DECOR[slug],
    slug,
    name,
    credits,
    unit,
    ...(creditsByVariant ? { creditsByVariant } : {}),
  };
}

const FLUX = poolModel('flux-3-video-extend', 'FLUX 3 Video', 796, 'second', {
  '720p': 619,
  '1080p': 796,
});
const LTX = poolModel('ltx-2.3-extend', 'LTX 2.3', 160, 'second');
// 0106(LQW-196):按输出秒 107 / 秒,不分档。
const GROK = poolModel('grok-extend-video', 'Grok Imagine Extend', 107, 'second');
const POOL = [FLUX, LTX, GROK] as never;

const fetchMock = vi.fn();

const generateButton = () =>
  screen
    .getAllByRole('button')
    .find((node) =>
      node.textContent?.includes('Generate')
    )! as HTMLButtonElement;

const priceText = () =>
  generateButton().textContent?.replace('Generate', '').trim() ?? '';

const cardValue = (title: string) =>
  screen.getByText(title, { selector: 'span' }).nextElementSibling
    ?.textContent ?? '';

const submittedBody = async () => {
  await waitFor(() =>
    expect(
      fetchMock.mock.calls.some(([input]) =>
        String(input).startsWith('/api/forms/creations/')
      )
    ).toBe(true)
  );
  const request = fetchMock.mock.calls.find(([input]) =>
    String(input).startsWith('/api/forms/creations/')
  )!;
  return {
    url: decodeURIComponent(String(request[0])),
    body: JSON.parse((request[1] as RequestInit).body as string) as {
      input: Record<string, unknown>;
    },
  };
};

beforeEach(() => {
  Object.defineProperties(Range.prototype, {
    getClientRects: { configurable: true, value: () => [] },
    getBoundingClientRect: {
      configurable: true,
      value: () => new DOMRect(),
    },
  });
  window.localStorage.clear();
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({ ok: false, json: async () => ({}) });
  vi.stubGlobal('fetch', fetchMock);
  window.history.replaceState = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('声明(data.ts / video-decor.ts)', () => {
  it('默认段是 ltx2-3;装饰三条按设计稿相对位次(FLUX → LTX → Grok)', () => {
    expect(DEFAULT_EXTEND_VIDEO_MODEL).toBe('ltx2-3');
    const ordered = Object.entries(EXTEND_VIDEO_MODEL_DECOR)
      .sort(([, a], [, b]) => a.order - b.order)
      .map(([slug, decor]) => [slug, decor.routeSlug]);
    expect(ordered).toEqual([
      ['flux-3-video-extend', 'flux-3-video'],
      ['ltx-2.3-extend', 'ltx2-3'],
      ['grok-extend-video', 'grok-imagine'],
    ]);
  });

  it('FLUX:上传标题 / 真闸限制句(MP4、50MB、2–15 s)/ 提示词卡 / Audio On / Output 三节', () => {
    const fields = fieldsOf('flux-3-video-extend');
    expect(fields.map((f) => f.kind)).toEqual([
      'modelCard',
      'videoUpload',
      'prompt',
      'switchRow',
      'selectCard',
    ]);
    expect(fieldOf('flux-3-video-extend', 'videoUpload')).toMatchObject({
      title: 'Choose a video to extend',
      hint: 'Supports MP4 files, 50MB max file size, 2s–15s duration',
      accept: '.mp4',
      minDurationSeconds: 2,
      maxDurationSeconds: 15,
      maxFileBytes: 50 * 1024 * 1024,
    });
    expect(fieldOf('flux-3-video-extend', 'prompt').title).toBe(
      'Describe how the video should continue'
    );
    expect(fieldOf('flux-3-video-extend', 'switchRow')).toMatchObject({
      label: 'Audio',
      value: true,
    });
    const output = fieldOf('flux-3-video-extend', 'selectCard');
    expect(output.title).toBe('Output');
    expect(output.value).toBe('16:9 | 720p | 5s');
    expect(output.panel?.sections.map((s) => s.kind)).toEqual([
      'modelAspect',
      'modelResolution',
      'modelDuration',
    ]);
  });

  it('LTX:上传标题 / 限制句(MP4/MOV、60MB、3–21 s)/ Direction 两项默认 Append (end)/ Output 4s / 无提示词卡', () => {
    const fields = fieldsOf('ltx-2.3-extend');
    expect(fields.some((f) => f.kind === 'prompt')).toBe(false);
    expect(fieldOf('ltx-2.3-extend', 'videoUpload')).toMatchObject({
      title: 'Choose a video to extend',
      hint: `MP4/MOV, ${MEDIA_UPLOAD_MAX_MB}MB max. 3–21s duration.`,
      minDurationSeconds: 3,
      maxDurationSeconds: 21,
    });
    const cards = fields.filter(
      (f): f is Extract<VideoField, { kind: 'selectCard' }> =>
        f.kind === 'selectCard'
    );
    expect(cards.map((c) => [c.title, c.value])).toEqual([
      ['Direction', 'Append (end)'],
      ['Output', '4s'],
    ]);
    const direction = cards[0].panel?.sections[0];
    expect(
      direction?.kind === 'segmented'
        ? {
            key: direction.param.key,
            options: direction.options.map((o) => [o.label, o.value]),
            defaultValue: direction.defaultValue,
          }
        : null
    ).toEqual({
      key: 'extendMode',
      options: [
        ['Append (end)', 'end'],
        ['Prepend (start)', 'start'],
      ],
      defaultValue: 'end',
    });
  });

  it('Grok:与池化前逐字相同', () => {
    expect(fieldOf('grok-extend-video', 'videoUpload')).toMatchObject({
      title: 'What will be extended?',
      hint: 'Supports MP4 files, 2s–15s duration',
      accept: '.mp4',
      minDurationSeconds: 2,
      maxDurationSeconds: 15,
    });
    expect(fieldOf('grok-extend-video', 'prompt')).toMatchObject({
      title: 'Describe how the video should continue',
      placeholder: 'Describe how the video should be extended (optional)',
    });
    expect(fieldOf('grok-extend-video', 'selectCard').value).toBe('6s | Auto');
  });
});

describe('上传闸', () => {
  it('FLUX 拒 16 s 片与 60MB 片;同一支片 LTX 放行', () => {
    const meta = { seconds: 16.2, width: 1280, height: 720 };
    expect(
      videoUploadRejection(fieldOf('flux-3-video-extend', 'videoUpload'), meta)
    ).toBe('This video is 16.2s — pick one that is 15s or shorter.');
    expect(
      videoUploadRejection(fieldOf('ltx-2.3-extend', 'videoUpload'), meta)
    ).toBeNull();

    const size = 60 * 1024 * 1024;
    expect(
      mediaUploadSizeRejection(
        size,
        fieldOf('flux-3-video-extend', 'videoUpload').maxFileBytes
      )
    ).toBe('This file is 60MB — pick one under 50MB.');
    expect(FLUX_EXTEND_MAX_BYTES).toBe(50 * 1024 * 1024);
    expect(
      mediaUploadSizeRejection(
        size,
        fieldOf('ltx-2.3-extend', 'videoUpload').maxFileBytes
      )
    ).toBeNull();
  });
});

describe('价签与卡面(工作台)', () => {
  it('FLUX 720p·5s ✦3095,切 1080p ✦3980;卡面 16:9 | 720p | 5s', async () => {
    render(
      <VideoWorkbench
        tool={TOOL}
        models={POOL}
        activeSlug="flux-3-video-extend"
      />
    );
    expect(cardValue('Output')).toBe('16:9 | 720p | 5s');
    expect(priceText()).toBe('3095');
    fireEvent.click(screen.getByText('Output', { selector: 'span' }));
    fireEvent.click(screen.getByRole('radio', { name: '1080p' }));
    await waitFor(() => expect(priceText()).toBe('3980'));
  });

  it('LTX 4s ✦640;Grok 6s ✦642;切模型卡面各自一份', async () => {
    render(
      <VideoWorkbench tool={TOOL} models={POOL} activeSlug="ltx-2.3-extend" />
    );
    expect(cardValue('Output')).toBe('4s');
    expect(cardValue('Direction')).toBe('Append (end)');
    expect(priceText()).toBe('640');

    fireEvent.click(screen.getByText('mock-select-grok-extend-video'));
    await waitFor(() => expect(cardValue('Output')).toBe('6s | Auto'));
    expect(priceText()).toBe(String(107 * 6));

    fireEvent.click(screen.getByText('mock-select-flux-3-video-extend'));
    await waitFor(() => expect(cardValue('Output')).toBe('16:9 | 720p | 5s'));
    expect(priceText()).toBe('3095');
  });

  it('Grok 按秒(LQW-196):Duration 滑到 2 ✦214、滑到 10 ✦1070', async () => {
    render(
      <VideoWorkbench
        tool={TOOL}
        models={POOL}
        activeSlug="grok-extend-video"
      />
    );
    expect(priceText()).toBe('642');
    fireEvent.click(screen.getByText('Output', { selector: 'span' }));
    fireEvent.change(screen.getByRole('slider'), { target: { value: '2' } });
    await waitFor(() => expect(cardValue('Output')).toBe('2s | Auto'));
    expect(priceText()).toBe(String(107 * 2));
    fireEvent.change(screen.getByRole('slider'), { target: { value: '10' } });
    await waitFor(() => expect(cardValue('Output')).toBe('10s | Auto'));
    expect(priceText()).toBe(String(107 * 10));
  });

  it('时长 / 方向按模型各记一份:LTX 拖到 8s + Prepend → Grok 仍 6s → 回 LTX 仍 8s / Prepend', async () => {
    render(
      <VideoWorkbench tool={TOOL} models={POOL} activeSlug="ltx-2.3-extend" />
    );
    fireEvent.click(screen.getByText('Output', { selector: 'span' }));
    const slider = screen.getByRole('slider');
    fireEvent.change(slider, { target: { value: '8' } });
    await waitFor(() => expect(cardValue('Output')).toBe('8s'));
    expect(priceText()).toBe('1280');
    fireEvent.click(screen.getByText('Direction', { selector: 'span' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Prepend (start)' }));
    await waitFor(() => expect(cardValue('Direction')).toBe('Prepend (start)'));

    fireEvent.click(screen.getByText('mock-select-grok-extend-video'));
    await waitFor(() => expect(cardValue('Output')).toBe('6s | Auto'));

    fireEvent.click(screen.getByText('mock-select-ltx-2.3-extend'));
    await waitFor(() => expect(cardValue('Output')).toBe('8s'));
    expect(cardValue('Direction')).toBe('Prepend (start)');
    expect(priceText()).toBe('1280');
  });

  it('Grok 的时长滑杆也按模型记(modelScopedParams 点名 duration):Grok 拖到 3s → 切 LTX 落它自己的默认 4s → 回 Grok 仍 3s', async () => {
    render(
      <VideoWorkbench
        tool={TOOL}
        models={POOL}
        activeSlug="grok-extend-video"
      />
    );
    fireEvent.click(screen.getByText('Output', { selector: 'span' }));
    fireEvent.change(screen.getByRole('slider'), { target: { value: '3' } });
    await waitFor(() => expect(cardValue('Output')).toBe('3s | Auto'));

    fireEvent.click(screen.getByText('mock-select-ltx-2.3-extend'));
    await waitFor(() => expect(cardValue('Direction')).toBe('Append (end)'));
    expect(cardValue('Output')).toBe('4s');
    expect(priceText()).toBe('640');

    fireEvent.click(screen.getByText('mock-select-grok-extend-video'));
    await waitFor(() => expect(cardValue('Output')).toBe('3s | Auto'));
  });
});

describe('提交体', () => {
  it('LTX:formId extend-video:ltx-2.3-extend、duration 4、extendMode end、videoUrl', async () => {
    saveVideoDraft('extend-video', {
      modelSlug: 'ltx-2.3-extend',
      input: { tool: 'extend-video', prompt: '', videoUrl: VIDEO_URL },
    });
    render(
      <VideoWorkbench tool={TOOL} models={POOL} activeSlug="ltx-2.3-extend" />
    );
    await waitFor(() => expect(generateButton().disabled).toBe(false));
    fireEvent.click(generateButton());
    const { url, body } = await submittedBody();
    expect(url).toContain('extend-video:ltx-2.3-extend');
    expect(body.input).toMatchObject({
      tool: 'extend-video',
      videoUrl: VIDEO_URL,
      duration: 4,
      toolParams: { extendMode: 'end' },
    });
    expect(body.input).not.toHaveProperty('resolution');
    expect(body.input).not.toHaveProperty('generateAudio');
  });

  it('Grok 2s(LQW-196):formId extend-video:grok-extend-video、duration 2、不带 resolution;价签 = 107 × 2', async () => {
    saveVideoDraft('extend-video', {
      modelSlug: 'grok-extend-video',
      input: { tool: 'extend-video', prompt: '', videoUrl: VIDEO_URL },
    });
    render(
      <VideoWorkbench
        tool={TOOL}
        models={POOL}
        activeSlug="grok-extend-video"
      />
    );
    fireEvent.click(screen.getByText('Output', { selector: 'span' }));
    fireEvent.change(screen.getByRole('slider'), { target: { value: '2' } });
    await waitFor(() => expect(priceText()).toBe('214'));
    await waitFor(() => expect(generateButton().disabled).toBe(false));
    fireEvent.click(generateButton());
    const { url, body } = await submittedBody();
    expect(url).toContain('extend-video:grok-extend-video');
    expect(body.input).toMatchObject({
      tool: 'extend-video',
      videoUrl: VIDEO_URL,
      duration: 2,
    });
    expect(body.input).not.toHaveProperty('resolution');
  });

  it('FLUX:提示词空时 Generate 灰(同一支片切 LTX 即可点 —— 灰的是提示词不是源片)', async () => {
    saveVideoDraft('extend-video', {
      modelSlug: 'flux-3-video-extend',
      input: { tool: 'extend-video', prompt: '', videoUrl: VIDEO_URL },
    });
    render(
      <VideoWorkbench
        tool={TOOL}
        models={POOL}
        activeSlug="flux-3-video-extend"
      />
    );
    await waitFor(() => expect(priceText()).toBe('3095'));
    expect(generateButton().disabled).toBe(true);
    fireEvent.click(screen.getByText('mock-select-ltx-2.3-extend'));
    await waitFor(() => expect(generateButton().disabled).toBe(false));
  });

  it('FLUX:formId extend-video:flux-3-video-extend、duration 5 / 720p / 16:9 / generateAudio true / prompt 非空', async () => {
    saveVideoDraft('extend-video', {
      modelSlug: 'flux-3-video-extend',
      input: {
        tool: 'extend-video',
        prompt: 'The sea monster dives back under the waves.',
        videoUrl: VIDEO_URL,
      },
    });
    render(
      <VideoWorkbench
        tool={TOOL}
        models={POOL}
        activeSlug="flux-3-video-extend"
      />
    );
    await waitFor(() => expect(generateButton().disabled).toBe(false));
    fireEvent.click(generateButton());
    const { url, body } = await submittedBody();
    expect(url).toContain('extend-video:flux-3-video-extend');
    expect(body.input).toMatchObject({
      tool: 'extend-video',
      prompt: 'The sea monster dives back under the waves.',
      videoUrl: VIDEO_URL,
      duration: 5,
      resolution: '720p',
      aspectRatio: '16:9',
      generateAudio: true,
    });
  });
});
