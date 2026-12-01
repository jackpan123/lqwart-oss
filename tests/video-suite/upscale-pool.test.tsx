// @vitest-environment jsdom

/**
 * LQW-45(并入 LQW-57):Upscale Video 由单一 FlashVSR 改成模型池(BytePlus vCube)。
 *
 * ① 声明:vCube 字段表 —— 上传区不变(标题 / 限制句 / 60 s 闸 / 200 高),三张卡自上而下
 *    Resolution(1440p 2K)/ Frame Rate(30fps)/ Mode(Standard),浮层恰好
 *    1080p HD · 1440p 2K · 4K / 30fps · 60fps / Standard · Pro(无描述行);不再有 FlashVSR
 *    的 upscaleFactor / outputQuality;
 * ② Frame Rate 是真卡(LQW-57):点开 aria-expanded false → true,选 60fps 卡面变、浮层关;
 * ③ 价签:空槽 Generate 灰;放片(4.2 s → 计 5 s)后四组 2K·30·Std 180 / 1080p·60·Std 180 /
 *    4K·30·Std 270 / 1080p·30·Pro 535,每切一下数字跟着变;
 * ④ 提交体:formId video-upscale:byteplus-vcube(Pro 单打 -pro 影子条)、videoUrl、
 *    duration 5、resolution、toolParams.frameRate / videoMode,不含 upscaleFactor / outputQuality。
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
import { modelBrandOf } from '@/shared/blocks/image-suite/provider-icons';
import {
  DEFAULT_UPSCALE_MODEL,
  UPSCALE_MODEL_DECOR,
} from '@/shared/blocks/image-suite/video-decor';
import { videoToolBySlug } from '@/shared/blocks/video-suite/data';
import { resolveVideoFields } from '@/shared/blocks/video-suite/model-fields';
import type { VideoField } from '@/shared/blocks/video-suite/types';
import { MEDIA_UPLOAD_MAX_MB } from '@/shared/lib/upload-limits';

vi.mock('@/core/i18n/navigation', () => ({
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock('@/shared/contexts/app', () => ({
  useAppContext: () => ({
    user: { id: 'lqw-45-test-user' },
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

// 源片 4.2 s → 计费 ceil = 5 s。
vi.mock('@/shared/lib/video-duration', () => ({
  sniffVideoMeta: vi.fn(async () => ({
    seconds: 4.2,
    width: 1280,
    height: 720,
  })),
}));

const { VideoWorkbench } = await import(
  '@/shared/blocks/video-suite/workbench'
);

const TOOL = videoToolBySlug('video-upscale')!;
const VIDEO_URL = 'https://media.example.com/test/paper-crane.mp4';

const MAIN: Record<string, number> = {
  '1080p@30fps': 18,
  '1080p@60fps': 36,
  '2k@30fps': 36,
  '2k@60fps': 54,
  '4k@30fps': 54,
  '4k@60fps': 89,
};
const PRO: Record<string, number> = {
  '1080p@30fps': 107,
  '1080p@60fps': 213,
  '2k@30fps': 213,
  '2k@60fps': 425,
  '4k@30fps': 425,
  '4k@60fps': 849,
};
const VCUBE = {
  ...UPSCALE_MODEL_DECOR['byteplus-vcube'],
  slug: 'byteplus-vcube',
  name: 'BytePlus vCube',
  credits: 89,
  unit: 'second',
  creditsByVariant: MAIN,
  pro: {
    slug: 'byteplus-vcube-pro',
    credits: 849,
    unit: 'second',
    creditsByVariant: PRO,
  },
};
const POOL = [VCUBE] as never;

const fieldsOfVcube = (): VideoField[] =>
  resolveVideoFields(TOOL, '', {
    ...UPSCALE_MODEL_DECOR['byteplus-vcube'],
    slug: 'byteplus-vcube',
  });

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

const cardButton = (title: string) =>
  screen.getByText(title, { selector: 'span' }).closest('button')!;

const pick = async (card: string, option: string) => {
  fireEvent.click(cardButton(card));
  fireEvent.click(await screen.findByRole('radio', { name: option }));
};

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

const withSourceVideo = () =>
  saveVideoDraft('video-upscale', {
    modelSlug: 'byteplus-vcube',
    input: { tool: 'video-upscale', prompt: '', videoUrl: VIDEO_URL },
  });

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
  it('默认段 byte-plus-vod;装饰只有 vCube 一条(New、设计稿描述句、Pro 影子条)', () => {
    expect(DEFAULT_UPSCALE_MODEL).toBe('byte-plus-vod');
    expect(Object.keys(UPSCALE_MODEL_DECOR)).toEqual(['byteplus-vcube']);
    expect(UPSCALE_MODEL_DECOR['byteplus-vcube']).toMatchObject({
      routeSlug: 'byte-plus-vod',
      flags: ['New'],
      tagline: 'Upscale videos with BytePlus vCube enhancement templates.',
      proSlug: 'byteplus-vcube-pro',
      order: 0,
    });
  });

  it('品牌标:vCube 主条与 Pro 影子条都落字节标(data-model-brand="seedream")', () => {
    expect(modelBrandOf('byteplus-vcube')).toBe('seedream');
    expect(modelBrandOf('byteplus-vcube-pro')).toBe('seedream');
    // FlashVSR 的旧判定不受影响。
    expect(modelBrandOf('flashvsr-upscale')).toBe('generic');
  });

  it('字段表:上传区不变 + 三张卡依次 Resolution / Frame Rate / Mode', () => {
    const fields = fieldsOfVcube();
    expect(fields.map((f) => f.kind)).toEqual([
      'modelCard',
      'videoUpload',
      'selectCard',
      'selectCard',
      'selectCard',
    ]);
    expect(fields[1]).toMatchObject({
      kind: 'videoUpload',
      title: 'Choose a video to upscale',
      hint: `MP4, MOV — up to ${MEDIA_UPLOAD_MAX_MB}MB, 1 min`,
      maxDurationSeconds: 60,
      height: 200,
    });
    const cards = fields.filter(
      (f): f is Extract<VideoField, { kind: 'selectCard' }> =>
        f.kind === 'selectCard'
    );
    const summary = cards.map((card) => {
      const section = card.panel?.sections[0];
      return section?.kind === 'segmented'
        ? {
            title: card.title,
            face: card.value,
            param: section.param,
            options: section.options.map((o) => o.label),
            values: section.options.map((o) => o.value),
            described: section.options.some((o) => o.description),
            defaultValue: section.defaultValue,
          }
        : null;
    });
    expect(summary).toEqual([
      {
        title: 'Resolution',
        face: '1440p 2K',
        param: { scope: 'core', key: 'resolution' },
        options: ['1080p HD', '1440p 2K', '4K'],
        values: ['1080p', '2k', '4k'],
        described: false,
        defaultValue: '2k',
      },
      {
        title: 'Frame Rate',
        face: '30fps',
        param: { scope: 'tool', key: 'frameRate' },
        options: ['30fps', '60fps'],
        values: [30, 60],
        described: false,
        defaultValue: 30,
      },
      {
        title: 'Mode',
        face: 'Standard',
        param: { scope: 'tool', key: 'videoMode' },
        options: ['Standard', 'Pro'],
        values: ['standard', 'pro'],
        described: false,
        defaultValue: 'standard',
      },
    ]);
    // FlashVSR 的两个键不再出现在任何一张卡上。
    expect(JSON.stringify(TOOL.fields)).not.toMatch(
      /upscaleFactor|outputQuality/
    );
  });
});

describe('Frame Rate 真卡(LQW-57)', () => {
  it('点卡 aria-expanded false → true、两档浮层;选 60fps 卡面变、浮层关;能再开能再关', async () => {
    render(
      <VideoWorkbench tool={TOOL} models={POOL} activeSlug="byteplus-vcube" />
    );
    expect(cardValue('Resolution')).toBe('1440p 2K');
    expect(cardValue('Frame Rate')).toBe('30fps');
    expect(cardValue('Mode')).toBe('Standard');

    const card = cardButton('Frame Rate');
    expect(card.tagName).toBe('BUTTON');
    expect(card.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(card);
    await waitFor(() =>
      expect(card.getAttribute('aria-expanded')).toBe('true')
    );
    expect(
      screen.getAllByRole('radio').map((node) => node.textContent?.trim())
    ).toEqual(['30fps', '60fps']);

    fireEvent.click(screen.getByRole('radio', { name: '60fps' }));
    await waitFor(() => expect(cardValue('Frame Rate')).toBe('60fps'));
    await waitFor(() =>
      expect(cardButton('Frame Rate').getAttribute('aria-expanded')).toBe(
        'false'
      )
    );

    fireEvent.click(cardButton('Frame Rate'));
    await waitFor(() =>
      expect(cardButton('Frame Rate').getAttribute('aria-expanded')).toBe(
        'true'
      )
    );
    fireEvent.click(cardButton('Frame Rate'));
    await waitFor(() =>
      expect(cardButton('Frame Rate').getAttribute('aria-expanded')).toBe(
        'false'
      )
    );
  });

  it('Resolution 浮层恰好三档,Mode 浮层恰好两档', async () => {
    render(
      <VideoWorkbench tool={TOOL} models={POOL} activeSlug="byteplus-vcube" />
    );
    fireEvent.click(cardButton('Resolution'));
    await waitFor(() =>
      expect(
        screen.getAllByRole('radio').map((node) => node.textContent?.trim())
      ).toEqual(['1080p HD', '1440p 2K', '4K'])
    );
    fireEvent.click(cardButton('Resolution'));
    fireEvent.click(cardButton('Mode'));
    await waitFor(() =>
      expect(
        screen.getAllByRole('radio').map((node) => node.textContent?.trim())
      ).toEqual(['Standard', 'Pro'])
    );
  });
});

describe('价签(每秒价 × ceil(秒数),与内核同一只拼键函数)', () => {
  it('空槽 Generate 灰', () => {
    render(
      <VideoWorkbench tool={TOOL} models={POOL} activeSlug="byteplus-vcube" />
    );
    expect(generateButton().disabled).toBe(true);
  });

  it('四组:2K·30·Std 180 → 1080p·60·Std 180 → 4K·30·Std 270 → 1080p·30·Pro 535,每切一下都跟着变', async () => {
    withSourceVideo();
    render(
      <VideoWorkbench tool={TOOL} models={POOL} activeSlug="byteplus-vcube" />
    );
    // 1. 默认:2k@30fps Standard 36/s × 5 s。
    await waitFor(() => expect(priceText()).toBe('180'));
    expect(generateButton().disabled).toBe(false);

    // 2. 1080p HD → 18/s(数字变了),再 60fps → 36/s。
    await pick('Resolution', '1080p HD');
    await waitFor(() => expect(priceText()).toBe('90'));
    await pick('Frame Rate', '60fps');
    await waitFor(() => expect(priceText()).toBe('180'));

    // 3. 4K + 30fps → 54/s。
    await pick('Resolution', '4K');
    await waitFor(() => expect(priceText()).toBe('445'));
    await pick('Frame Rate', '30fps');
    await waitFor(() => expect(priceText()).toBe('270'));

    // 4. 1080p HD + 30fps + Pro → 影子条 107/s。
    await pick('Resolution', '1080p HD');
    await waitFor(() => expect(priceText()).toBe('90'));
    await pick('Mode', 'Pro');
    await waitFor(() => expect(priceText()).toBe('535'));
  });
});

describe('提交体', () => {
  it('默认组:formId video-upscale:byteplus-vcube、duration 5、2k、frameRate 30、videoMode standard', async () => {
    withSourceVideo();
    render(
      <VideoWorkbench tool={TOOL} models={POOL} activeSlug="byteplus-vcube" />
    );
    await waitFor(() => expect(generateButton().disabled).toBe(false));
    fireEvent.click(generateButton());
    const { url, body } = await submittedBody();
    expect(url).toContain('video-upscale:byteplus-vcube');
    expect(url).not.toContain('byteplus-vcube-pro');
    expect(body.input).toMatchObject({
      tool: 'video-upscale',
      videoUrl: VIDEO_URL,
      duration: 5,
      resolution: '2k',
      toolParams: { frameRate: 30, videoMode: 'standard' },
    });
    const params = body.input.toolParams as Record<string, unknown>;
    expect(params).not.toHaveProperty('upscaleFactor');
    expect(params).not.toHaveProperty('outputQuality');
  });

  it('Pro 单:formId 换 video-upscale:byteplus-vcube-pro、videoMode pro', async () => {
    withSourceVideo();
    render(
      <VideoWorkbench tool={TOOL} models={POOL} activeSlug="byteplus-vcube" />
    );
    await waitFor(() => expect(generateButton().disabled).toBe(false));
    await pick('Resolution', '1080p HD');
    await pick('Mode', 'Pro');
    await waitFor(() => expect(priceText()).toBe('535'));
    fireEvent.click(generateButton());
    const { url, body } = await submittedBody();
    expect(url).toContain('video-upscale:byteplus-vcube-pro');
    expect(body.input).toMatchObject({
      duration: 5,
      resolution: '1080p',
      toolParams: { frameRate: 30, videoMode: 'pro' },
    });
  });
});
