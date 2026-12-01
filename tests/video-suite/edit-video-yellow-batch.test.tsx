// @vitest-environment jsdom

/**
 * LQW-38:Edit Video 对齐收尾批。
 *
 *    Image / Clear Prompt;`Time Range` 卡换成内联选段(双柄 0.1 s、最小间距 2.0、
 *    最长 20.0、读数 `x.xs`、槽空禁用);核心 duration = ceil(选段)、toolParams
 *    startTime 一位小数 + retakeSeconds 精确选段;Replace Mode 独占一行、浮层三项、
 *    卡面短名;Audio only 时提示词可空(前端 + 服务端同规则);
 * ② Grok:描述句、无 Enhance、源片 > 8 s 拒收;
 * ③ Kling 两面占位句不变(Wan 2.7 / HappyHorse 随阿里系下架移除,LQW-302);
 *    switchx 三面原句不变;
 * ⑤ 切模型按模型记 Output / 音轨开关(modify-video 另记 keepAudio;LQW-163 起全体视频面
 *    的 Output 三节 + 音轨恒定按模型记);
 * ⑥ 空态价签:Gemini = 每秒价 × 5,其余 0。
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

import { buildEditVideoForms } from '@/config/tools/video-forms';
import { saveVideoDraft } from '@/shared/blocks/image-suite/creation-memory';
import {
  EDIT_VIDEO_MODEL_DECOR,
  VIDEO_MODEL_DECOR,
} from '@/shared/blocks/image-suite/video-decor';
import { VIDEO_TOOLS, videoToolBySlug } from '@/shared/blocks/video-suite/data';
import {
  modelScopedSlots,
  resolveVideoFields,
  videoUploadRejection,
} from '@/shared/blocks/video-suite/model-fields';
import {
  defaultRetakeRange,
  normalizeRetakeRange,
  retakeSubmission,
} from '@/shared/blocks/video-suite/retake-range';
import type { VideoField } from '@/shared/blocks/video-suite/types';

vi.mock('@/core/i18n/navigation', () => ({
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock('@/shared/contexts/app', () => ({
  useAppContext: () => ({
    user: { id: 'lqw-38-test-user' },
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

// 模型弹框:每条要切的模型一颗直切钮(真弹框的交互不在本票范围)。
vi.mock('@/shared/blocks/image-suite/model-selector', () => ({
  ModelSelector: ({ onSelect }: { onSelect: (slug: string) => void }) => (
    <div>
      {[
        'kling-o1-edit',
        'kling-3-omni-edit',
        'veo-3.1',
        'kling-3-omni-video',
      ].map((slug) => (
        <button key={slug} type="button" onClick={() => onSelect(slug)}>
          {`mock-select-${slug}`}
        </button>
      ))}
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

// 账本 §1 源片:720×1280、5.06 s。
vi.mock('@/shared/lib/video-duration', () => ({
  sniffVideoMeta: vi.fn(async () => ({
    seconds: 5.06,
    width: 720,
    height: 1280,
  })),
}));

const { VideoWorkbench } = await import(
  '@/shared/blocks/video-suite/workbench'
);

const TOOL = videoToolBySlug('modify-video')!;
const VIDEO_URL = 'https://media.example.com/test/brown-coat.mp4';

const fieldsOf = (slug: string): VideoField[] =>
  resolveVideoFields(TOOL, '', { ...EDIT_VIDEO_MODEL_DECOR[slug], slug });

function fieldOf<K extends VideoField['kind']>(
  slug: string,
  kind: K
): Extract<VideoField, { kind: K }> {
  const field = fieldsOf(slug).find((entry) => entry.kind === kind);
  if (!field) throw new Error(`${slug} has no ${kind}`);
  return field as Extract<VideoField, { kind: K }>;
}

/** 池条目:装饰 + 名字 / 价(2026-09-25 生产 fiber 读数)。 */
function poolModel(
  slug: string,
  credits: number,
  creditsByVariant?: Record<string, number>
) {
  return {
    ...EDIT_VIDEO_MODEL_DECOR[slug],
    slug,
    name: slug,
    credits,
    unit: 'second',
    ...(creditsByVariant ? { creditsByVariant } : {}),
  };
}

const GEMINI = poolModel('gemini-omni-flash-edit', 160, { '720p': 160 });
const KLING_O1 = poolModel('kling-o1-edit', 248, {
  '720p': 195,
  '1080p': 248,
});
const KLING_OMNI = poolModel('kling-3-omni-edit', 195, { '720p': 195 });
const GROK = poolModel('grok-imagine-edit', 89, { '480p': 89 });
const LTX = poolModel('ltx-2.3-retake', 160);

const fetchMock = vi.fn();

const generateButton = () =>
  screen
    .getAllByRole('button')
    .find((node) =>
      node.textContent?.includes('Generate')
    )! as HTMLButtonElement;

/** 钮面数字(没数字 = 空串)。 */
const priceText = () =>
  generateButton().textContent?.replace('Generate', '').trim() ?? '';

/** 选择卡 / 开关行的值行(标题 span 的下一格)。 */
const cardValue = (title: string) =>
  screen.getByText(title, { selector: 'span' }).nextElementSibling
    ?.textContent ?? '';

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

/* ------------------------------------------------------------------ *
 * 声明(data.ts)
 * ------------------------------------------------------------------ */

describe('LTX 2.3 Retake 面的声明(账本 8-10)', () => {
  it('提示词卡:设计稿标题 / 描述句 / placeholder,工具条不摆 Camera 与 Enhance', () => {
    const prompt = fieldOf('ltx-2.3-retake', 'prompt');
    expect(prompt).toMatchObject({
      title: 'Describe the retake',
      caption:
        'Pick the range to redo and say what should change, e.g. a different camera direction or new dialogue.',
      placeholder:
        'Describe how you want to modify this section of the video. Use @ to reference the uploaded video.',
      promptTools: true,
      cameraTool: false,
      enhanceTool: false,
      optionalWhen: { param: 'retakeMode', value: 'replace_audio' },
    });
    expect(prompt.examples).toBeUndefined();
  });

  it('`Time Range` 卡没了,换成内联选段;Replace Mode 独占一行、三项按设计稿序、卡面短名', () => {
    const fields = fieldsOf('ltx-2.3-retake');
    expect(
      fields.some((f) => f.kind === 'selectCard' && f.title === 'Time Range')
    ).toBe(false);
    expect(fieldOf('ltx-2.3-retake', 'retakeRange')).toMatchObject({
      title: 'Range to retake (at least 2 seconds)',
      minSpan: 2,
      maxSpan: 20,
      step: 0.1,
      startParam: 'startTime',
      spanParam: 'retakeSeconds',
    });
    const mode = fields.find(
      (f) => f.kind === 'selectCard' && f.title === 'Replace Mode'
    );
    expect(mode && mode.kind === 'selectCard' && mode.half).toBeFalsy();
    const section =
      mode?.kind === 'selectCard' ? mode.panel?.sections[0] : undefined;
    expect(
      section?.kind === 'segmented'
        ? section.options.map((o) => [o.label, o.value, o.faceLabel])
        : null
    ).toEqual([
      ['Replace audio and video', 'replace_audio_and_video', 'Audio + Video'],
      ['Replace video only', 'replace_video', 'Video only'],
      ['Replace audio only', 'replace_audio', 'Audio only'],
    ]);
    expect(mode?.kind === 'selectCard' ? mode.panel?.title : null).toBe(
      'Replace Mode'
    );
  });
});

describe('Grok 面的声明(账本 8-9)', () => {
  it('描述句、无 Enhance、源片 8 s 上限', () => {
    expect(fieldOf('grok-imagine-edit', 'prompt')).toMatchObject({
      caption: "Edit the clip with a text instruction, powered by xAI Grok Imagine.",
      enhanceTool: false,
      cameraTool: false,
    });
    expect(fieldOf('grok-imagine-edit', 'videoUpload').maxDurationSeconds).toBe(
      8
    );
  });

  it('Grok 源片 9.2 s → 拒收(与本面现有时长闸同一套措辞);6 s 放行', () => {
    const upload = fieldOf('grok-imagine-edit', 'videoUpload');
    expect(
      videoUploadRejection(upload, { seconds: 9.2, width: 854, height: 480 })
    ).toBe('This video is 9.2s — pick one that is 8s or shorter.');
    expect(
      videoUploadRejection(upload, { seconds: 6, width: 854, height: 480 })
    ).toBeNull();
  });
});

describe('占位句', () => {
  it('Kling O1 / 3.0 Omni 是 Kling 两行', () => {
    for (const slug of ['kling-o1-edit', 'kling-3-omni-edit']) {
      expect(fieldOf(slug, 'prompt').placeholder).toMatch(
        /^Use text, images, or elements as instructions/
      );
    }
  });
});

describe('边长闸(账本 3-7)', () => {
  it('声明:Kling O1 / Kling 3.0 Omni 720–2160,其余三面不加', () => {
    const sides = Object.fromEntries(
      Object.keys(EDIT_VIDEO_MODEL_DECOR)
        // 阿里系下架(LQW-302):装饰条留给旧深链跳转,表单已摘。
        .filter((slug) => slug !== 'wan-2.7-edit' && slug !== 'happyhorse-edit')
        .map((slug) => {
          const upload = fieldOf(slug, 'videoUpload');
          return [slug, [upload.minSide ?? null, upload.maxSide ?? null]];
        })
    );
    expect(sides).toEqual({
      'gemini-omni-flash-edit': [null, null],
      'kling-o1-edit': [720, 2160],
      'kling-3-omni-edit': [720, 2160],
      'grok-imagine-edit': [null, null],
      'ltx-2.3-retake': [null, null],
    });
  });

  it('Kling O1 放 854×480 的片 → `Resolution too low (854×480). Each side must be at least 720px.`;同一支片 Gemini 放行', () => {
    const meta = { seconds: 5, width: 854, height: 480 };
    expect(
      videoUploadRejection(fieldOf('kling-o1-edit', 'videoUpload'), meta)
    ).toBe('Resolution too low (854×480). Each side must be at least 720px.');
    expect(
      videoUploadRejection(fieldOf('kling-3-omni-edit', 'videoUpload'), meta)
    ).toBe('Resolution too low (854×480). Each side must be at least 720px.');
    expect(
      videoUploadRejection(
        fieldOf('gemini-omni-flash-edit', 'videoUpload'),
        meta
      )
    ).toBeNull();
  });

  it('长边超过 2160 的片拒收:Kling O1 / Kling 3.0 Omni 放 4096×2160 → `Resolution too high (4096×2160). Each side must be at most 2160px.`', () => {
    const meta = { seconds: 5, width: 4096, height: 2160 };
    for (const slug of ['kling-o1-edit', 'kling-3-omni-edit']) {
      expect(videoUploadRejection(fieldOf(slug, 'videoUpload'), meta)).toBe(
        'Resolution too high (4096×2160). Each side must be at most 2160px.'
      );
    }
    // 边界:恰好 2160 放行。
    expect(
      videoUploadRejection(fieldOf('kling-o1-edit', 'videoUpload'), {
        seconds: 5,
        width: 3840,
        height: 2160,
      })
    ).toBe(
      'Resolution too high (3840×2160). Each side must be at most 2160px.'
    );
    expect(
      videoUploadRejection(fieldOf('kling-o1-edit', 'videoUpload'), {
        seconds: 5,
        width: 2160,
        height: 1080,
      })
    ).toBeNull();
  });

  it('switchx 两面(Relight / Replace Background)超 1920 仍是原句', () => {
    for (const slug of ['relight-video', 'replace-background']) {
      const tool = videoToolBySlug(slug)!;
      const upload = resolveVideoFields(tool, '', null).find(
        (f) => f.kind === 'videoUpload'
      );
      if (upload?.kind !== 'videoUpload') throw new Error(`${slug} no upload`);
      expect(
        videoUploadRejection(upload, { seconds: 4, width: 3840, height: 2160 })
      ).toMatch(/^The video exceeds the maximum supported resolution/);
    }
  });

  it('探测失败(meta = null)放行,供应商兜底', () => {
    expect(
      videoUploadRejection(fieldOf('kling-o1-edit', 'videoUpload'), null)
    ).toBeNull();
  });
});

describe('按模型记参 / 空态价签的声明只挂 modify-video', () => {
  it('modelScopedParams = resolution + keepAudio;emptyPriceSeconds 一条 5、四条 0', () => {
    expect(TOOL.modelScopedParams).toEqual(['resolution', 'keepAudio']);
    expect(TOOL.emptyPriceSeconds).toEqual({
      'gemini-omni-flash-edit': 5,
      'kling-o1-edit': 0,
      'kling-3-omni-edit': 0,
      'grok-imagine-edit': 0,
      'ltx-2.3-retake': 0,
    });
    const others = VIDEO_TOOLS.filter((tool) => tool.slug !== 'modify-video');
    // Extend Video 池(LQW-61)另记 Grok 的时长滑杆与 LTX 的方向(见其测试)。
    expect(
      others
        .filter((tool) => tool.modelScopedParams)
        .map((tool) => [tool.slug, tool.modelScopedParams])
    ).toEqual([['extend-video', ['duration', 'extendMode']]]);
    expect(others.filter((tool) => tool.emptyPriceSeconds)).toEqual([]);
  });

  it('modelScopedSlots:Kling O1 表的 Audio 开关与 Output 档', () => {
    const slots = modelScopedSlots(fieldsOf('kling-o1-edit'), [
      'resolution',
      'keepAudio',
    ]);
    expect(slots.map((slot) => [slot.param, slot.kind])).toEqual([
      ['keepAudio', 'switch'],
      ['resolution', 'panel'],
    ]);
  });
});

/* ------------------------------------------------------------------ *
 * 选段纯函数
 * ------------------------------------------------------------------ */

describe('内联选段的规整与提交体换算', () => {
  const limits = { minSpan: 2, maxSpan: 20 };

  it('放 5.06 s 源片:默认 0 – 5.06,提交 duration 6 / startTime 0 / retakeSeconds 5.06', () => {
    const range = defaultRetakeRange(5.06, 20);
    expect(range).toEqual({ start: 0, end: 5.06 });
    expect(retakeSubmission(range)).toEqual({
      duration: 6,
      startTime: 0,
      seconds: 5.06,
    });
  });

  it('片长超过 20 s:默认 0.0 – 20.0', () => {
    expect(defaultRetakeRange(21, 20)).toEqual({ start: 0, end: 20 });
  });

  it('1.0 – 3.5 → duration 3 / startTime 1 / retakeSeconds 2.5;0 – 2 → 2 / 0 / 2', () => {
    expect(retakeSubmission({ start: 1, end: 3.5 })).toEqual({
      duration: 3,
      startTime: 1,
      seconds: 2.5,
    });
    expect(retakeSubmission({ start: 0, end: 2 })).toEqual({
      duration: 2,
      startTime: 0,
      seconds: 2,
    });
    // 浮点尾差不多收一秒(4.1 − 2.1 = 1.9999999999999996)。
    expect(retakeSubmission({ start: 2.1, end: 4.1 }).duration).toBe(2);
  });

  it('两柄间距不小于 2.0、终点不超片长、选段不超 20.0', () => {
    expect(
      normalizeRetakeRange({ start: 1, end: 1.5 }, 5.06, limits, 'end')
    ).toEqual({ start: 1, end: 3 });
    expect(
      normalizeRetakeRange({ start: 4, end: 5.06 }, 5.06, limits, 'start')
    ).toEqual({ start: 3.06, end: 5.06 });
    expect(
      normalizeRetakeRange({ start: 0, end: 9 }, 5.06, limits, 'end')
    ).toEqual({ start: 0, end: 5.06 });
    expect(
      normalizeRetakeRange({ start: 0, end: 21 }, 21, limits, 'end')
    ).toEqual({ start: 0, end: 20 });
  });
});

/* ------------------------------------------------------------------ *
 * 服务端(video-forms)
 * ------------------------------------------------------------------ */

describe('服务端:LTX Audio only 允许空提示词', () => {
  const forms = buildEditVideoForms([
    { slug: 'ltx-2.3-retake', credits: 160, unit: 'second' },
    { slug: 'kling-o1-edit', credits: 248, unit: 'second' },
  ]);
  const base = {
    tool: 'modify-video',
    prompt: '',
    videoUrl: VIDEO_URL,
    duration: 2,
  };

  it('ltx-2.3-retake:replace_audio 空提示词放行;其余两种模式仍拦', () => {
    const [ltx] = forms;
    expect(
      ltx.inputSchema.safeParse({
        ...base,
        toolParams: { retakeMode: 'replace_audio', startTime: 0 },
      }).success
    ).toBe(true);
    for (const retakeMode of ['replace_video', 'replace_audio_and_video']) {
      expect(
        ltx.inputSchema.safeParse({ ...base, toolParams: { retakeMode } })
          .success
      ).toBe(false);
    }
  });

  it('其余模型不受影响:同样的 toolParams 空提示词仍拦', () => {
    const [, kling] = forms;
    expect(
      kling.inputSchema.safeParse({
        ...base,
        toolParams: { retakeMode: 'replace_audio' },
      }).success
    ).toBe(false);
  });
});

/* ------------------------------------------------------------------ *
 * 面板(jsdom)
 * ------------------------------------------------------------------ */

describe('LTX 2.3 Retake 面板', () => {
  it('槽空:两个 slider 禁用、读数 0.0s / 0.0s、无预览帧;钮灰、钮面 0', () => {
    render(
      <VideoWorkbench
        tool={TOOL}
        models={[LTX] as never}
        activeSlug="ltx-2.3-retake"
      />
    );
    expect(
      screen.getByText('Range to retake (at least 2 seconds)')
    ).toBeTruthy();
    const sliders = screen.getAllByRole('slider');
    expect(sliders).toHaveLength(2);
    for (const slider of sliders) {
      expect(slider.getAttribute('aria-disabled')).toBe('true');
      expect(slider.getAttribute('aria-valuemax')).toBe('0');
    }
    expect(screen.getAllByText('0.0s')).toHaveLength(2);
    expect(screen.queryByText('Start')).toBeNull();
    expect(screen.queryByText('Time Range')).toBeNull();
    expect(cardValue('Replace Mode')).toBe('Audio + Video');
    expect(generateButton().disabled).toBe(true);
    expect(priceText()).toBe('0');
    // 工具条恰好两颗。
    expect(screen.queryByRole('button', { name: 'Enhance Prompt' })).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Add camera movement' })
    ).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Prompt from Image' })
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Clear Prompt' })).toBeTruthy();
    expect(
      screen.getByText(
        'Pick the range to redo and say what should change, e.g. a different camera direction or new dialogue.'
      )
    ).toBeTruthy();
  });

  it('放源片:默认 0.0s / 5.1s、价 960;方向键调到 1.0 / 3.5 → 价 480;Audio only 空提示词可提交,提交体 duration 3 / startTime 1 / retakeSeconds 2.5', async () => {
    saveVideoDraft('modify-video', {
      modelSlug: 'ltx-2.3-retake',
      input: { tool: 'modify-video', prompt: '', videoUrl: VIDEO_URL },
    });
    render(
      <VideoWorkbench
        tool={TOOL}
        models={[LTX] as never}
        activeSlug="ltx-2.3-retake"
      />
    );
    await waitFor(() => expect(screen.getByText('5.1s')).toBeTruthy());
    expect(screen.getByText('0.0s')).toBeTruthy();
    expect(screen.getByText('Start')).toBeTruthy();
    expect(screen.getByText('End')).toBeTruthy();
    const [startThumb, endThumb] = screen.getAllByRole('slider');
    expect(startThumb.getAttribute('aria-valuemax')).toBe('5.06');
    expect(endThumb.getAttribute('aria-valuenow')).toBe('5.06');
    await waitFor(() => expect(priceText()).toBe('960'));

    for (let i = 0; i < 10; i += 1) {
      fireEvent.keyDown(startThumb, { key: 'ArrowRight' });
    }
    for (let i = 0; i < 16; i += 1) {
      fireEvent.keyDown(endThumb, { key: 'ArrowLeft' });
    }
    expect(screen.getByText('1.0s')).toBeTruthy();
    expect(screen.getByText('3.5s')).toBeTruthy();
    expect(priceText()).toBe('480');

    // 右柄一直往左按:停在起点 + 2.0。
    for (let i = 0; i < 30; i += 1) {
      fireEvent.keyDown(endThumb, { key: 'ArrowLeft' });
    }
    expect(endThumb.getAttribute('aria-valuenow')).toBe('3');
    for (let i = 0; i < 5; i += 1) {
      fireEvent.keyDown(endThumb, { key: 'ArrowRight' });
    }
    expect(screen.getByText('3.5s')).toBeTruthy();

    // 提示词空:Audio + Video 下灰;切 Audio only 可点。
    expect(generateButton().disabled).toBe(true);
    fireEvent.click(screen.getByText('Replace Mode', { selector: 'span' }));
    const options = screen.getAllByRole('radio');
    expect(options.map((node) => node.textContent)).toEqual([
      'Replace audio and video',
      'Replace video only',
      'Replace audio only',
    ]);
    fireEvent.click(options[1]);
    expect(cardValue('Replace Mode')).toBe('Video only');
    expect(generateButton().disabled).toBe(true);
    fireEvent.click(screen.getAllByRole('radio')[2]);
    expect(cardValue('Replace Mode')).toBe('Audio only');
    await waitFor(() => expect(generateButton().disabled).toBe(false));

    fireEvent.click(generateButton());
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([input]) =>
          String(input).startsWith('/api/forms/creations/')
        )
      ).toBe(true)
    );
    const request = fetchMock.mock.calls.find(([input]) =>
      String(input).startsWith('/api/forms/creations/')
    );
    const body = JSON.parse(
      (request?.[1] as RequestInit | undefined)?.body as string
    ) as { input: Record<string, unknown> };
    expect(body.input.prompt).toBe('');
    expect(body.input.duration).toBe(3);
    expect(body.input.toolParams).toMatchObject({
      startTime: 1,
      retakeSeconds: 2.5,
      retakeMode: 'replace_audio',
    });
  });
});

describe('Grok 面板', () => {
  it('描述句在、工具条只有 Prompt from Image / Clear Prompt;放 5.06 s 源片价 534', async () => {
    saveVideoDraft('modify-video', {
      modelSlug: 'grok-imagine-edit',
      input: { tool: 'modify-video', prompt: '', videoUrl: VIDEO_URL },
    });
    render(
      <VideoWorkbench
        tool={TOOL}
        models={[GROK] as never}
        activeSlug="grok-imagine-edit"
      />
    );
    expect(
      screen.getByText(
        "Edit the clip with a text instruction, powered by xAI Grok Imagine."
      )
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Enhance Prompt' })).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Prompt from Image' })
    ).toBeTruthy();
    await waitFor(() => expect(priceText()).toBe('534'));
  });
});

describe('空态价签(账本 6-1)', () => {
  it.each([
    ['gemini-omni-flash-edit', GEMINI, '800'],
    ['kling-o1-edit', KLING_O1, '0'],
    ['kling-3-omni-edit', KLING_OMNI, '0'],
    ['grok-imagine-edit', GROK, '0'],
    ['ltx-2.3-retake', LTX, '0'],
  ])('%s 槽空:钮灰、钮面 %s、钮下无字', (slug, model, expected) => {
    render(
      <VideoWorkbench tool={TOOL} models={[model] as never} activeSlug={slug} />
    );
    expect(generateButton().disabled).toBe(true);
    expect(priceText()).toBe(expected);
    expect(screen.queryByText(/to continue\./)).toBeNull();
  });

  it('空态价签不外溢:lip-sync 清空后钮仍无数字', () => {
    render(
      <VideoWorkbench
        tool={videoToolBySlug('lip-sync')!}
        models={
          [
            {
              ...poolModel('kling-o1-edit', 100),
              slug: 'kling-avatar',
              unit: 'job',
            },
          ] as never
        }
        activeSlug="kling-avatar"
      />
    );
    expect(priceText()).toBe('');
  });
});

describe('切模型按模型记 Output / 音轨(账本 3-8)', () => {
  it('Kling 3.0 Omni → Kling O1 显示 1080p;O1 改 720p + Audio On → 切回 Kling 3.0 Omni 是它自己的 720p、无音轨开关 → 回 O1 仍 720p / On', async () => {
    saveVideoDraft('modify-video', {
      modelSlug: 'kling-3-omni-edit',
      input: {
        tool: 'modify-video',
        prompt: 'Change the coat to red',
        videoUrl: VIDEO_URL,
      },
    });
    render(
      <VideoWorkbench
        tool={TOOL}
        models={[KLING_O1, KLING_OMNI] as never}
        activeSlug="kling-3-omni-edit"
      />
    );
    expect(cardValue('Output')).toBe('720p');

    fireEvent.click(screen.getByText('mock-select-kling-o1-edit'));
    await waitFor(() => expect(cardValue('Output')).toBe('1080p'));
    const audio = () => screen.getAllByRole('switch')[0];
    expect(audio().getAttribute('aria-checked')).toBe('false');

    fireEvent.click(screen.getByText('Output', { selector: 'span' }));
    fireEvent.click(screen.getByRole('radio', { name: '720p' }));
    fireEvent.click(audio());
    expect(cardValue('Output')).toBe('720p');
    expect(audio().getAttribute('aria-checked')).toBe('true');

    fireEvent.click(screen.getByText('mock-select-kling-3-omni-edit'));
    await waitFor(() =>
      expect(screen.queryAllByRole('switch')).toHaveLength(0)
    );
    expect(cardValue('Output')).toBe('720p');

    fireEvent.click(screen.getByText('mock-select-kling-o1-edit'));
    await waitFor(() =>
      expect(screen.queryAllByRole('switch')).toHaveLength(1)
    );
    expect(cardValue('Output')).toBe('720p');
    expect(audio().getAttribute('aria-checked')).toBe('true');
    // 源片与提示词跟着走。
    expect(screen.getByText('Change the coat to red')).toBeTruthy();
  });

  it('create-video 池切模型:音轨开关也按模型记(LQW-163,Output 三节 + 音轨恒定按模型)', async () => {
    const decor = (slug: string) => ({
      ...VIDEO_MODEL_DECOR[slug],
      slug,
      name: slug,
      credits: 100,
      unit: 'job',
    });
    const models = [decor('veo-3.1'), decor('kling-3-omni-video')] as never;
    const audioSwitch = () =>
      screen
        .getAllByRole('switch')
        .find((node) => node.getAttribute('aria-label') !== 'Auto Polish')!;
    // Kling 3.0 Omni 自己的默认(新鲜渲染、无草稿)。
    const fresh = render(
      <VideoWorkbench
        tool={videoToolBySlug('create-video')!}
        models={models}
        activeSlug="kling-3-omni-video"
      />
    );
    const klingDefault = audioSwitch().getAttribute('aria-checked');
    fresh.unmount();
    window.localStorage.clear();

    render(
      <VideoWorkbench
        tool={videoToolBySlug('create-video')!}
        models={models}
        activeSlug="veo-3.1"
      />
    );
    const before = audioSwitch().getAttribute('aria-checked');
    fireEvent.click(audioSwitch());
    const toggled = audioSwitch().getAttribute('aria-checked');
    expect(toggled).not.toBe(before);
    await act(async () => {
      fireEvent.click(screen.getByText('mock-select-kling-3-omni-video'));
    });
    await waitFor(() => expect(window.history.replaceState).toHaveBeenCalled());
    expect(audioSwitch().getAttribute('aria-checked')).toBe(klingDefault);
    await act(async () => {
      fireEvent.click(screen.getByText('mock-select-veo-3.1'));
    });
    expect(audioSwitch().getAttribute('aria-checked')).toBe(toggled);
  });
});
