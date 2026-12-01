// @vitest-environment jsdom

/**
 * LQW-71:Lip-Sync 🟡 细节批。
 *
 *    两个 stop #968dff / #5d50f6、一条 evenodd path);Byte Plus Omni Human 1.5
 *    行挂 Cube(声明 panelIcon,与设置卡同一颗);Kling 两行仍是 Kling 标、
 *    白牌仍是双环标;资产库徽章(resolveBrand)对 Omni 仍是字节标。
 *    紧凑壳,jsdom 无布局 → 断言类名);声明只挂在 lip-sync 的 Quality / Mode /
 *    Resolution 四张卡上,经渲染器透传到浮层;f2v Output、Motion Sync 等其余
 *    浮层仍是缺省壳。
 */
import type { ReactNode } from 'react';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ModelSelector } from '@/shared/blocks/image-suite/model-selector';
import {
  ModelBrandGlyph,
  ModelBrandIcon,
  modelBrandOf,
} from '@/shared/blocks/image-suite/provider-icons';
import {
  LIPSYNC_MODEL_DECOR,
  MOTION_MODEL_DECOR,
} from '@/shared/blocks/image-suite/video-decor';
import { VIDEO_TOOLS, videoToolBySlug } from '@/shared/blocks/video-suite/data';
import {
  CardSettingsPanel,
  type ResolvedPanelSection,
} from '@/shared/blocks/video-suite/fields';
import { CubeIcon } from '@/shared/blocks/video-suite/icons';
import { videoSelectorState } from '@/shared/blocks/video-suite/model-selector-data';
import type { VideoField } from '@/shared/blocks/video-suite/types';

vi.mock('@/core/i18n/navigation', () => ({
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock('@/shared/contexts/app', () => ({
  useAppContext: () => ({
    user: { id: 'lqw-71-test-user' },
    setIsShowSignModal: vi.fn(),
    refreshCredits: vi.fn(async () => {}),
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

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok: false, json: async () => ({}) }))
  );
  window.history.replaceState = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/* ------------------------------------------------------------------ *
 * 小工具
 * ------------------------------------------------------------------ */

/** 生产显示名(0048 迁移的 displayName)。 */
const LIPSYNC_NAMES: Record<string, string> = {
  'creatify-aurora': 'Creatify Aurora',
  'sync-lipsync-v3': 'Lqwart Lip Sync',
  'kling-avatar': 'Kling Avatar',
  'kling-lipsync-v1': 'Kling Lipsync V1',
  'omnihuman-1.5': 'Byte Plus Omni Human 1.5',
};

/** 与 projectToolPool 同形:decor 整个展开 + slug / name(价签位本测不用)。 */
const LIPSYNC_POOL = Object.entries(LIPSYNC_MODEL_DECOR)
  .map(([slug, decor]) => ({
    ...decor,
    slug,
    name: LIPSYNC_NAMES[slug] ?? slug,
    credits: 100,
    unit: 'job',
  }))
  .sort((a, b) => a.order - b.order);

const classes = (node: Element | null) =>
  new Set((node?.getAttribute('class') ?? '').split(/\s+/).filter(Boolean));

function renderGlyph(slug: string) {
  const { container } = render(<ModelBrandGlyph slug={slug} />);
  return container.querySelector('svg')!;
}

function cubePathData(): string[] {
  const { container, unmount } = render(<CubeIcon />);
  const paths = Array.from(container.querySelectorAll('path')).map(
    (path) => path.getAttribute('d') ?? ''
  );
  unmount();
  return paths;
}

/** 一张 selectCard 的定位:`<tool>:<字段表>:<卡名>`,字段表 = `*` / mode / model。 */
function panelCards(): {
  id: string;
  field: Extract<VideoField, { kind: 'selectCard' }>;
}[] {
  const out: {
    id: string;
    field: Extract<VideoField, { kind: 'selectCard' }>;
  }[] = [];
  const walk = (tool: string, table: string, fields: readonly VideoField[]) => {
    for (const field of fields) {
      if (field.kind === 'selectCard' && field.panel) {
        out.push({ id: `${tool}:${table}:${field.title}`, field });
      }
    }
  };
  for (const tool of VIDEO_TOOLS) {
    walk(tool.slug, '*', tool.fields);
    for (const [mode, fields] of Object.entries(tool.fieldsByMode ?? {})) {
      walk(tool.slug, mode, fields);
    }
    for (const [model, fields] of Object.entries(tool.fieldsByModel ?? {})) {
      walk(tool.slug, model, fields);
    }
  }
  return out;
}

describe('3-5 lip-sync 模型面板五行图标', () => {
  const renderPanel = () => {
    const { entries, mode } = videoSelectorState(LIPSYNC_POOL, null);
    render(
      <ModelSelector
        open
        title="Model"
        mode={mode}
        entries={entries}
        selected={['creatify-aurora']}
        onClose={vi.fn()}
        onSelect={vi.fn()}
      />
    );
    const rows = screen.getAllByTestId('model-row');
    return {
      mode,
      slugs: rows.map((row) => row.getAttribute('data-slug')),
      icon: (slug: string) =>
        rows
          .find((row) => row.getAttribute('data-slug') === slug)!
          .querySelector('[data-model-brand]')!,
    };
  };

  it('Omni 行画 Cube(三条描边 path,与设置卡 CubeIcon 同一颗),品牌归属仍是字节', () => {
    const { icon } = renderPanel();
    const omni = icon('omnihuman-1.5');
    expect(omni.getAttribute('data-model-icon')).toBe('cube');
    expect(omni.getAttribute('data-model-brand')).toBe('seedream');
    const svg = omni.querySelector('svg')!;
    expect(svg.getAttribute('stroke')).toBe('currentColor');
    expect(svg.getAttribute('fill')).toBe('none');
    const paths = Array.from(svg.querySelectorAll('path')).map((path) =>
      path.getAttribute('d')
    );
    expect(paths).toHaveLength(3);
    expect(paths).toEqual(cubePathData());
  });

  it('只有 Omni 条目带 panelIcon;其余条目形状与此前相同(不带该键)', () => {
    const { entries } = videoSelectorState(LIPSYNC_POOL, null);
    expect(
      entries.filter((entry) => 'panelIcon' in entry).map((entry) => entry.slug)
    ).toEqual(['omnihuman-1.5']);
  });
});

describe('3-5 面板之外不受影响', () => {
  it('资产库徽章 / 模型卡:Omni 仍按 resolveBrand 解成字节标,不是 Cube', () => {
    expect(modelBrandOf('omnihuman-1.5')).toBe('seedream');
    const cube = cubePathData();
    const glyph = renderGlyph('omnihuman-1.5');
    const paths = Array.from(glyph.querySelectorAll('path')).map((path) =>
      path.getAttribute('d')
    );
    expect(paths).not.toEqual(cube);
    // 模型卡走同一只 ModelBrandIcon、不传覆盖 → 没有 data-model-icon。
    const { container } = render(
      <ModelBrandIcon
        slug="omnihuman-1.5"
        provider=""
        name="Byte Plus Omni Human 1.5"
      />
    );
    const host = container.querySelector('[data-model-brand]')!;
    expect(host.getAttribute('data-model-brand')).toBe('seedream');
    expect(host.hasAttribute('data-model-icon')).toBe(false);
  });
});

/* ------------------------------------------------------------------ *
 * ② 5-4 设置浮层外壳
 * ------------------------------------------------------------------ */

const MODE_WITH_DESC: ResolvedPanelSection = {
  key: 'videoMode',
  kind: 'segmented',
  title: '',
  options: [
    { label: 'Standard', value: 'standard', description: '720p, 24fps' },
    { label: 'Pro', value: 'pro', description: '1080p, 48fps' },
  ],
  value: 'standard',
};

const QUALITY_NO_DESC: ResolvedPanelSection = {
  key: 'videoMode',
  kind: 'segmented',
  title: '',
  options: [
    { label: 'Fast', value: 'standard' },
    { label: 'Pro', value: 'pro' },
  ],
  value: 'standard',
};

function renderShell(
  title: string,
  section: ResolvedPanelSection,
  variant?: 'radio'
) {
  // 真锚:没有锚时浮层不定位、保持 visibility:hidden(读屏树里查不到)。
  const anchor = document.createElement('div');
  document.body.appendChild(anchor);
  render(
    <CardSettingsPanel
      anchor={anchor}
      title={title}
      width={320}
      variant={variant}
      sections={[section]}
      onChange={vi.fn()}
      onClose={vi.fn()}
    />
  );
  return screen.getByRole('group', { name: title });
}

describe('5-4 radio 外壳(设计稿 FormRadioGroup 紧凑壳)', () => {
  it('外壳 p-8 / r16 / 纵向 gap 4,宽 320;标题行 p-8、字 13/20 medium', () => {
    const panel = renderShell('Mode', MODE_WITH_DESC, 'radio');
    expect(panel.getAttribute('data-panel-variant')).toBe('radio');
    const shell = classes(panel);
    for (const token of [
      'p-2',
      'gap-1',
      'rounded-[16px]',
      'flex-col',
      'fixed',
    ]) {
      expect(shell.has(token)).toBe(true);
    }
    expect(shell.has('p-5')).toBe(false);
    expect(shell.has('gap-4')).toBe(false);
    // jsdom 的 cssstyle 会把 min() 序列化走样,只认宽度数值在。
    expect(panel.style.width).toContain('320px');

    const heading = within(panel).getByRole('heading', { name: 'Mode' });
    const headingClass = classes(heading);
    for (const token of ['text-[13px]', 'leading-5', 'font-medium']) {
      expect(headingClass.has(token)).toBe(true);
    }
    expect(headingClass.has('font-semibold')).toBe(false);
    expect(classes(heading.parentElement).has('p-2')).toBe(true);
  });

  it('选项组 r12 + 1px 描边、无内距、选项间 gap 2;选项 gap 4 / px8 / py10 / r12', () => {
    const panel = renderShell('Mode', MODE_WITH_DESC, 'radio');
    const group = classes(within(panel).getByRole('radiogroup'));
    for (const token of ['border', 'rounded-[12px]', 'gap-0.5']) {
      expect(group.has(token)).toBe(true);
    }
    expect(group.has('p-1')).toBe(false);
    const options = within(panel).getAllByRole('radio');
    expect(options).toHaveLength(2);
    for (const option of options) {
      const tokens = classes(option);
      for (const token of [
        'flex-col',
        'items-center',
        'justify-center',
        'gap-1',
        'px-2',
        'py-2.5',
        'rounded-[12px]',
      ]) {
        expect(tokens.has(token)).toBe(true);
      }
      expect(tokens.has('gap-1.5')).toBe(false);
    }
  });

  it('选项名 13/20 medium;描述 12/16 medium(kling-avatar 的两段描述)', () => {
    const panel = renderShell('Mode', MODE_WITH_DESC, 'radio');
    const name = classes(within(panel).getByText('Standard'));
    for (const token of ['text-[13px]', 'leading-5', 'font-medium']) {
      expect(name.has(token)).toBe(true);
    }
    const description = classes(within(panel).getByText('720p, 24fps'));
    for (const token of ['text-[12px]', 'leading-4', 'font-medium']) {
      expect(description.has(token)).toBe(true);
    }
    expect(description.has('text-[11px]')).toBe(false);
  });

  it('无描述的单选(Quality / Mode / Resolution)不渲染描述位', () => {
    const panel = renderShell('Quality', QUALITY_NO_DESC, 'radio');
    const options = within(panel).getAllByRole('radio');
    for (const option of options) {
      expect(option.children).toHaveLength(1);
    }
  });
});

describe('5-4 缺省壳不变', () => {
  it('不声明 variant = 现行通用壳(p-20 / gap-16 / 标题 14/20 semibold / 组 p-4)', () => {
    const panel = renderShell('Output', MODE_WITH_DESC);
    expect(panel.hasAttribute('data-panel-variant')).toBe(false);
    const shell = classes(panel);
    expect(shell.has('p-5')).toBe(true);
    expect(shell.has('gap-4')).toBe(true);
    expect(shell.has('p-2')).toBe(false);
    const heading = classes(
      within(panel).getByRole('heading', { name: 'Output' })
    );
    expect(heading.has('text-[14px]')).toBe(true);
    expect(heading.has('font-semibold')).toBe(true);
    const group = classes(within(panel).getByRole('radiogroup'));
    expect(group.has('p-1')).toBe(true);
    expect(group.has('gap-1')).toBe(true);
    expect(group.has('border')).toBe(false);
    for (const option of within(panel).getAllByRole('radio')) {
      const tokens = classes(option);
      expect(tokens.has('gap-1.5')).toBe(true);
      expect(tokens.has('rounded-[10px]')).toBe(true);
    }
    expect(
      classes(within(panel).getByText('720p, 24fps')).has('text-[11px]')
    ).toBe(true);
  });

  it('声明只挂在 lip-sync 的 Quality / Mode / Resolution 四张卡上(均 320 宽)', () => {
    const radio = panelCards().filter(
      (card) => card.field.panel?.variant === 'radio'
    );
    expect(radio.map((card) => card.id).sort()).toEqual(
      [
        'lip-sync:*:Quality',
        'lip-sync:kling-avatar:Mode',
        'lip-sync:omnihuman-1.5:Mode',
        'lip-sync:omnihuman-1.5:Resolution',
      ].sort()
    );
    for (const card of radio) expect(card.field.panel?.width).toBe(320);
  });

  it('f2v / t2v 的 Output、Seedance 2.0 的 Mode、Motion Sync / Replace Character / Edit Video 的浮层都没有声明', () => {
    const cards = panelCards();
    const find = (tool: string, title: string) =>
      cards.filter(
        (card) =>
          card.id.startsWith(`${tool}:`) && card.id.endsWith(`:${title}`)
      );
    const output = [
      ...find('animate-video', 'Output'),
      ...find('create-video', 'Output'),
    ];
    expect(output.length).toBeGreaterThan(0);
    for (const card of output)
      expect(card.field.panel?.variant).toBeUndefined();
    const seedanceMode = cards.filter(
      (card) => card.field.title === 'Mode' && card.field.value === 'Normal'
    );
    expect(seedanceMode.length).toBeGreaterThan(0);
    for (const card of seedanceMode) {
      expect(card.field.panel?.variant).toBeUndefined();
      expect(card.field.panel?.width).toBe(360);
    }
    for (const tool of ['motion-sync', 'replace-character', 'modify-video']) {
      expect(videoToolBySlug(tool)).toBeDefined();
      for (const card of cards.filter((item) =>
        item.id.startsWith(`${tool}:`)
      )) {
        expect(card.field.panel?.variant).toBeUndefined();
      }
    }
  });
});

/* ------------------------------------------------------------------ *
 * 5-4 面上行为(工作台真渲染)
 * ------------------------------------------------------------------ */

const LIP_TOOL = videoToolBySlug('lip-sync')!;

/** 卡名恰为 `Mode` 的那张设置卡(`Model` 卡也以 Mode 开头,不能按前缀找)。 */
const modeCard = () => screen.getByText('Mode').closest('button')!;

describe('5-4 kling-avatar 的 Mode 浮层', () => {
  const renderAvatar = () =>
    render(
      <VideoWorkbench
        tool={LIP_TOOL}
        models={
          [
            LIPSYNC_POOL.find((model) => model.slug === 'kling-avatar')!,
            LIPSYNC_POOL.find((model) => model.slug === 'omnihuman-1.5')!,
          ].map((model) =>
            model.slug === 'kling-avatar'
              ? {
                  ...model,
                  pro: { slug: 'kling-avatar-pro', credits: 200, unit: 'job' },
                }
              : model
          ) as never
        }
        activeSlug="kling-avatar"
      />
    );

  it('点段即切值、卡面值跟着变;Esc 关', () => {
    renderAvatar();
    const card = modeCard();
    expect(card.textContent).toContain('Standard');
    fireEvent.click(card);
    const popover = screen.getByRole('group', { name: 'Mode' });
    fireEvent.click(within(popover).getByRole('radio', { name: /Pro/ }));
    expect(card.textContent).toContain('Pro');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('group', { name: 'Mode' })).toBeNull();
  });

  it('点浮层外面即关', () => {
    renderAvatar();
    fireEvent.click(modeCard());
    expect(screen.queryByRole('group', { name: 'Mode' })).not.toBeNull();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('group', { name: 'Mode' })).toBeNull();
  });

  /*
   * 渲染器(video-form-panel.tsx)把 panel 的 title / subtitle / width 逐个传给
   * CardSettingsPanel —— variant 也要这样透传,声明才到得了浮层(第一次施工
   * 0699c09d 就断在这一根线上)。
   */
  it('工作台里弹出的 Mode 浮层是 radio 壳', () => {
    renderAvatar();
    const card = modeCard();
    fireEvent.click(card);
    const popover = screen.getByRole('group', { name: 'Mode' });
    expect(popover.getAttribute('data-panel-variant')).toBe('radio');
    expect(classes(popover).has('p-2')).toBe(true);
  });
});

describe('5-4 同一渲染器下没声明的浮层仍是缺省壳', () => {
  it('Motion Sync 的 Video Mode 浮层:无 data-panel-variant、外壳 p-5', () => {
    render(
      <VideoWorkbench
        tool={videoToolBySlug('motion-sync')!}
        models={
          [
            {
              ...MOTION_MODEL_DECOR['kling-v3-motion'],
              slug: 'kling-v3-motion',
              name: 'Kling 3.0',
              credits: 195,
              unit: 'second',
              pro: {
                slug: 'kling-v3-motion-pro',
                credits: 248,
                unit: 'second',
              },
            },
          ] as never
        }
        activeSlug="kling-v3-motion"
      />
    );
    fireEvent.click(screen.getByText('Video Mode').closest('button')!);
    const popover = screen.getByRole('group', { name: 'Video Mode' });
    expect(popover.hasAttribute('data-panel-variant')).toBe(false);
    expect(classes(popover).has('p-5')).toBe(true);
    expect(classes(popover).has('p-2')).toBe(false);
  });
});
