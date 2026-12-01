// @vitest-environment happy-dom
import type { ComponentProps } from 'react';
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PipelineShotEditor } from '@/shared/blocks/studio/studio-pipeline-shot-editor';
import type { DirectorShot } from '@/shared/contracts/director';

import { renderDirector } from '../helpers/director-intl';

const supply = vi.hoisted(() => ({ assistance: false }));
vi.mock('@/platform/registry/provider-policy', () => ({
  get PROMPT_ASSISTANCE_AVAILABLE() { return supply.assistance; },
}));

/**
 * 请求形状(有首帧 → animate-video)。
 */
afterEach(() => {
  supply.assistance = false;
  cleanup();
  vi.unstubAllGlobals();
});

const model = (slug: string, name: string, tagline: string) =>
  ({
    slug,
    name,
    tagline,
    credits: 10,
    unit: 'second',
    durations: [5, 10],
    resolutions: ['720p', '1080p'],
    t2vAspectRatios: ['16:9', '9:16'],
    audio: false,
  }) as never;

const catalog = {
  t2v: [model('seedance-2.5', 'Seedance 2.5', '30秒长镜头')],
  i2v: [
    model('minimax-h3', 'MiniMax-H3', '超强编辑能力，性价比首选'),
    model('seedance-2.5', 'Seedance 2.5', '30秒长镜头'),
  ],
  tools: {},
};

const shot = {
  id: 'sh1',
  sceneId: 'sc1',
  order: 'a',
  title: null,
  activeVersionId: 'v1',
  versions: [
    {
      id: 'v1',
      shotId: 'sh1',
      type: 'image',
      source: 'generated',
      resourceUrl: 'https://m/frame.png',
      resourceThumbnailUrl: null,
      resourceMetadata: null,
      createdAt: 0,
    },
  ],
} as DirectorShot;

function renderEditor(overrides: Record<string, unknown> = {}) {
  const props = {
    shot,
    label: '镜头 1',
    sceneDescription: '雨夜，橘猫蹲在便利店屋檐下。',
    catalog,
    aspectRatioLock: '9:16',
    generating: false,
    onSubmit: vi.fn(async () => ({ ok: true as const, jobId: 'j1' })),
    onAskAgent: vi.fn(),
    onOpenTimeline: vi.fn(),
    onOpenShotView: vi.fn(),
    onClose: vi.fn(),
    ...overrides,
  };
  renderDirector(
    <PipelineShotEditor
      {...(props as unknown as ComponentProps<typeof PipelineShotEditor>)}
    />
  );
  return props;
}

describe('PipelineShotEditor', () => {
  it('removes fal assistance and unavailable HD tools without changing the prompt', () => {
    const network = vi.fn(); vi.stubGlobal('fetch', network);
    renderEditor();
    expect(screen.queryByRole('button', { name: '提示词助手' })).toBeNull();
    expect(screen.queryByLabelText('翻译')).toBeNull();
    expect(screen.queryByRole('button', { name: '视频高清' })).toBeNull();
    expect(screen.getByLabelText('镜头提示词').textContent).toBe('雨夜，橘猫蹲在便利店屋檐下。');
    expect(network).not.toHaveBeenCalled();
  });

  it('reviews assisted text before applying and never starts generation', async () => {
    // UI safety contract for a future approved helper implementation.
    supply.assistance = true;
    const fetchMock = vi.fn(async () =>
      Response.json({ success: true, data: { text: '近景，橘猫抬头。' } })
    );
    vi.stubGlobal('fetch', fetchMock);
    const props = renderEditor();
    fireEvent.click(screen.getByRole('button', { name: '提示词助手' }));
    await screen.findByLabelText('修改后的提示词');
    expect(screen.getByLabelText('镜头提示词')).toHaveProperty(
      'textContent',
      '雨夜，橘猫蹲在便利店屋檐下。'
    );
    fireEvent.click(screen.getByRole('button', { name: '应用修改' }));
    expect(screen.getByLabelText('镜头提示词')).toHaveProperty(
      'textContent',
      '近景，橘猫抬头。'
    );
    expect(props.onSubmit).not.toHaveBeenCalled();
  });

  it('preserves a newer edit while an assistant request is in flight', async () => {
    // UI safety contract for a future approved helper implementation.
    supply.assistance = true;
    let resolve!: (value: Response) => void;
    vi.stubGlobal(
      'fetch',
      vi.fn(
        () =>
          new Promise<Response>((done) => {
            resolve = done;
          })
      )
    );
    renderEditor();
    fireEvent.click(screen.getByRole('button', { name: '提示词助手' }));
    const editor = screen.getByLabelText('镜头提示词');
    fireEvent.paste(editor, {
      clipboardData: { getData: () => '用户最新修改' },
    });
    resolve(Response.json({ success: true, data: { text: '旧请求的结果' } }));
    await screen.findByLabelText('修改后的提示词');
    expect(screen.getByRole('button', { name: '应用修改' })).toHaveProperty(
      'disabled',
      true
    );
    expect(screen.getByLabelText('镜头提示词')).toHaveProperty(
      'textContent',
      '用户最新修改雨夜，橘猫蹲在便利店屋檐下。'
    );
  });

  it('preserves the original when assistance fails', async () => {
    // UI safety contract for a future approved helper implementation.
    supply.assistance = true;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ success: false }, { status: 502 }))
    );
    renderEditor();
    fireEvent.change(screen.getByLabelText('翻译'), {
      target: { value: 'English' },
    });
    await vi.waitFor(() => expect(screen.getByText(/原文已保留/)).toBeTruthy());
    expect(screen.getByLabelText('镜头提示词')).toHaveProperty(
      'textContent',
      '雨夜，橘猫蹲在便利店屋檐下。'
    );
  });

  it('shows the toolbar, tabs and the flagship default model', () => {
    renderEditor();
    for (const name of [
      '一键替换素材',
      'AI 剪辑',
      '反推提示词',
      '片段重拍',
      '深度提取',
      '裁剪',
      '标签',
      '更多',
    ]) {
      expect(
        screen.getByRole('button', { name: new RegExp(name) })
      ).toBeTruthy();
    }
    expect(screen.getByRole('button', { name: '提示词' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Agent 对话' })).toBeTruthy();
    expect(screen.getByText('图片1 · 首帧')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Seedance 2.5/ })).toBeTruthy();
  });

  it('lists models with their one-line tagline', () => {
    renderEditor();
    fireEvent.click(screen.getByRole('button', { name: /Seedance 2.5/ }));
    expect(screen.getByText('超强编辑能力，性价比首选')).toBeTruthy();
  });

  it('regenerates from the starting frame with the picked settings', async () => {
    const props = renderEditor();
    fireEvent.change(screen.getByLabelText('时长'), {
      target: { value: '10' },
    });
    fireEvent.click(screen.getByRole('button', { name: '生成' }));
    await vi.waitFor(() => expect(props.onSubmit).toHaveBeenCalledTimes(1));
    expect(props.onSubmit).toHaveBeenCalledWith({
      tool: 'animate-video',
      modelSlug: 'seedance-2.5',
      modelName: 'Seedance 2.5',
      shotId: 'sh1',
      input: {
        prompt: '雨夜，橘猫蹲在便利店屋檐下。',
        duration: 10,
        resolution: '720p',
        imageUrls: ['https://m/frame.png'],
      },
    });
  });

  it('sends the Agent 对话 text to the director', () => {
    const props = renderEditor();
    fireEvent.click(screen.getByRole('button', { name: 'Agent 对话' }));
    fireEvent.change(screen.getByLabelText('告诉导演你想怎么改这一镜…'), {
      target: { value: '让橘猫抬头看向镜头' },
    });
    fireEvent.click(screen.getByRole('button', { name: '发送给导演' }));
    expect(props.onAskAgent).toHaveBeenCalledWith('让橘猫抬头看向镜头');
  });
});

describe('PipelineShotEditor — 多图参考分镜段重拍(LQW-327)', () => {
  const refModel = {
    ...(model('seedance-2.5', 'Seedance 2.5', '30秒长镜头') as object),
    credits: 708,
    creditsByVariant: { '480p': 336, '720p': 708 },
    durations: [4, 5, 10, 12, 15],
    resolutions: ['480p', '720p', '1080p'],
    referenceVideo: { maxImages: 30, resolutions: ['480p', '720p'] },
  } as never;
  const segmentCatalog = {
    t2v: [model('kling-x', 'Kling X', '无参考'), refModel],
    i2v: [],
    tools: {},
  };
  const segment = {
    durationSec: 14,
    cuts: [{ index: 1, framing: '全景', camera: '固定', action: '擦柜台' }],
    videoPrompt: '镜头1：全景，林晚擦柜台。',
    referenceImages: [
      {
        role: 'character',
        anchorId: 'a2',
        name: '林晚',
        url: 'https://m/linwan.png',
      },
      {
        role: 'scene',
        anchorId: 'a1',
        name: '便利店',
        url: 'https://m/store.png',
      },
    ],
  };
  const segmentShot = { ...shot, activeVersionId: null, versions: [] };

  it('defaults to the segment prompt, its references and reference-capable models, and reshoots with them', async () => {
    const props = renderEditor({
      shot: segmentShot,
      label: '分镜 2',
      segment,
      catalog: segmentCatalog,
      aspectRatioLock: '16:9',
    });
    expect(screen.getByLabelText('镜头提示词')).toHaveProperty(
      'textContent',
      '镜头1：全景，林晚擦柜台。'
    );
    /* 图1 场景主图,图2 起角色主图(与 Agent 出段视频同一顺序)。 */
    expect(
      screen.getAllByRole('img').map((img) => img.getAttribute('alt'))
    ).toEqual(['便利店', '林晚']);
    expect(screen.getByText('参考图 · 场景主图 + 角色主图')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Seedance 2.5/ }));
    expect(screen.queryByText('Kling X')).toBeNull();

    /* 段 14 秒 → 收口到最近档 15 秒;清晰度只给带参考的两档。 */
    expect(screen.getByLabelText('时长')).toHaveProperty('value', '15');
    fireEvent.change(screen.getByLabelText('清晰度'), {
      target: { value: '480p' },
    });
    fireEvent.change(screen.getByLabelText('时长'), {
      target: { value: '4' },
    });
    expect(screen.getByText(`◇ ${336 * 4}`)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '生成' }));
    await vi.waitFor(() => expect(props.onSubmit).toHaveBeenCalledTimes(1));
    expect(props.onSubmit).toHaveBeenCalledWith({
      tool: 'create-video',
      modelSlug: 'seedance-2.5',
      modelName: 'Seedance 2.5',
      shotId: 'sh1',
      input: {
        prompt:
          '角色参考：@图2是「林晚」\n场景参考：@图1是「便利店」\n场景连续性：场景主图是空间布局的依据。保持门窗、柜台、固定道具的相对位置、文字与时钟读数；切换机位不改变布景，不镜像场景。多视角图仅辅助理解，不覆盖主图。时间变化须由剧情明确说明。\n人物一致性：每个角色的脸、发型、服装严格以对应角色参考图为准，跨镜头、跨分镜保持一致；角色参考图里的背景、站姿与光线不沿用。文字只描述动作、表情、站位与对白，不重新设计人物造型。\n镜头1：全景，林晚擦柜台。',
        duration: 4,
        resolution: '480p',
        imageUrls: ['https://m/store.png', 'https://m/linwan.png'],
        aspectRatio: '16:9',
      },
    });
  });

  it('defaults to the storyboard plan’s model and resolution, not the catalogue default', () => {
    const otherRef = {
      ...(refModel as object),
      slug: 'vidu-q4',
      name: 'Vidu Q4',
      credits: 500,
      creditsByVariant: { '480p': 200, '720p': 500 },
    } as never;
    renderEditor({
      shot: segmentShot,
      segment,
      storyboardPlan: {
        mode: 'multi_ref',
        videoModelSlug: 'vidu-q4',
        resolution: '720p',
      },
      catalog: { ...segmentCatalog, t2v: [refModel, otherRef] },
      aspectRatioLock: '16:9',
    });
    expect(screen.getByRole('button', { name: /Vidu Q4/ })).toBeTruthy();
    expect(screen.getByLabelText('清晰度')).toHaveProperty('value', '720p');
    expect(screen.getByText(`◇ ${500 * 15}`)).toBeTruthy();
  });

  it('a segment without a scene main image cannot be reshot and says why', () => {
    renderEditor({
      shot: segmentShot,
      segment: { ...segment, referenceImages: [segment.referenceImages[0]] },
      catalog: segmentCatalog,
    });
    expect(screen.getByText(/Use one scene main image/)).toBeTruthy();
    expect(
      screen.getByRole('button', { name: '生成' }).hasAttribute('disabled')
    ).toBe(true);
  });
});

describe('nearestDuration', () => {
  it('picks the closest allowed length, the shorter one on a tie', async () => {
    const { nearestDuration } = await import(
      '@/shared/blocks/studio/studio-pipeline-shot-editor'
    );
    expect(nearestDuration([5, 10], 7)).toBe(5);
    expect(nearestDuration([5, 10], 8)).toBe(10);
    expect(nearestDuration([5, 10, 15], 12.5)).toBe(10);
    expect(nearestDuration([], 10)).toBeNull();
  });
});

it('advanced inspection and retake controls never submit a generation automatically', () => {
  const props = renderEditor();
  for (const name of ['反推提示词', '深度提取', '片段重拍'])
    fireEvent.click(screen.getByRole('button', { name }));
  expect(props.onSubmit).not.toHaveBeenCalled();
  expect(props.onAskAgent).not.toHaveBeenCalled();
});

it('hides retired upscale even when an old catalog still supplies it', async () => {
  const onTool = vi.fn();
  const props = renderEditor({
    shot: {
      ...shot,
      versions: [
        {
          ...shot.versions[0],
          type: 'video',
          resourceMetadata: { duration: 4 },
        },
      ],
    },
    onTool,
    catalog: {
      ...catalog,
      tools: {
        upscale: {
          slug: 'byteplus-vcube',
          name: 'BytePlus vCube',
          credits: 89,
          unit: 'second',
          creditsByVariant: {
            '1080p@30fps': 18,
            '1080p@60fps': 36,
            '2k@30fps': 36,
          },
        },
      },
    },
  });
  const prompt = screen.getByLabelText('镜头提示词');
  const original = prompt.textContent;
  expect(screen.queryByRole('button', { name: '视频高清' })).toBeNull();
  expect(screen.getByLabelText('镜头提示词').textContent).toBe(original);
  expect(onTool).not.toHaveBeenCalled();
  expect(props.onSubmit).not.toHaveBeenCalled();
  expect(props.onAskAgent).not.toHaveBeenCalled();
});
it('saves only the selected label without starting a job', async () => {
  const fetcher = vi.fn(async () => Response.json({ success: true, data: {} }));
  vi.stubGlobal('fetch', fetcher);
  const props = renderEditor();
  fireEvent.pointerDown(screen.getByRole('button', { name: '标签' }), {
    button: 0,
    ctrlKey: false,
    pointerType: 'mouse',
  });
  fireEvent.click(screen.getByRole('checkbox', { name: '蓝色' }));
  await vi.waitFor(() =>
    expect(fetcher).toHaveBeenCalledWith(
      '/api/director/shots/sh1',
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ colorLabel: 'blue' }),
      })
    )
  );
  expect(props.onSubmit).not.toHaveBeenCalled();
});
