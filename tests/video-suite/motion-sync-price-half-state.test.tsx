// @vitest-environment jsdom

/**
 * resolve,计价只读参考片时长 —— 只放参考片、秒数探出后四条都出 ✦(每秒价 ×
 * ceil 秒数)且灰;空态与只放主体仍无数字;补上主体后可点、数字不变。
 */
import type { ReactNode } from 'react';
import {
  act,
  cleanup,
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
};

const MODELS = [
  {
    ...POOL_BASE,
    slug: 'kling-v3-motion',
    name: 'Kling 3.0',
    credits: 195,
    unit: 'second',
    routeSlug: 'kling-v3',
    order: 0,
    pro: { slug: 'kling-v3-motion-pro', credits: 248, unit: 'second' },
  },
  {
    ...POOL_BASE,
    slug: 'kling-2-6-motion',
    name: 'Kling 2.6',
    credits: 107,
    unit: 'second',
    routeSlug: 'kling2-6',
    order: 1,
    pro: { slug: 'kling-2-6-motion-pro', credits: 170, unit: 'second' },
  },
  {
    ...POOL_BASE,
    slug: 'wan-motion',
    name: 'Wan 2.2',
    credits: 89,
    unit: 'second',
    routeSlug: 'wan2-2',
    order: 2,
  },
  {
    ...POOL_BASE,
    slug: 'dreamactor-v2',
    name: 'DreamActor',
    credits: 107,
    unit: 'second',
    routeSlug: 'byte-plus-dreamactor-m2',
    order: 3,
  },
];

const MOTION_TOOL = videoToolBySlug('motion-sync')!;
const IMAGE_URL = 'https://media.example.com/test/crane.png';
const VIDEO_URL = 'https://media.example.com/test/pumpitup.mp4';

const generateButton = () =>
  screen
    .getAllByRole('button')
    .find((node) =>
      node.textContent?.includes('Generate')
    )! as HTMLButtonElement;

beforeEach(() => {
  window.localStorage.clear();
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

const renderWith = (slug: string) =>
  render(
    <VideoWorkbench
      tool={MOTION_TOOL}
      models={MODELS as never}
      activeSlug={slug}
    />
  );

describe('Motion Sync 半态价签四条模型(LQW-120,账本 6-5)', () => {
  it('四条模型都在 priceWhileMissingModels 里', () => {
    expect([...(MOTION_TOOL.priceWhileMissingModels ?? [])].sort()).toEqual(
      MODELS.map((model) => model.slug).sort()
    );
  });

  for (const model of MODELS) {
    const expected = String(model.credits * 12);

    it(`${model.slug} 空态:灰钮无数字`, async () => {
      renderWith(model.slug);
      await act(async () => {
        await Promise.resolve();
      });
      expect(generateButton().textContent).not.toMatch(/\d/);
      expect(generateButton().disabled).toBe(true);
    });

    it(`${model.slug} 只放参考片:出 ${model.credits} × 12 = ${expected}、仍灰、钮下无提示`, async () => {
      saveVideoDraft('motion-sync', { input: { videoUrl: VIDEO_URL } });
      renderWith(model.slug);
      await waitFor(() =>
        expect(generateButton().textContent).toContain(expected)
      );
      expect(generateButton().disabled).toBe(true);
      expect(screen.queryByText(/to continue\./)).toBeNull();
    });

    it(`${model.slug} 只放主体:仍无数字`, async () => {
      saveVideoDraft('motion-sync', { input: { imageUrl: IMAGE_URL } });
      renderWith(model.slug);
      await screen.findByRole('button', { name: 'Replace' });
      expect(generateButton().textContent).not.toMatch(/\d/);
      expect(generateButton().disabled).toBe(true);
    });

    it(`${model.slug} 两槽齐:可点、数字不变 ${expected}`, async () => {
      saveVideoDraft('motion-sync', {
        input: { imageUrl: IMAGE_URL, videoUrl: VIDEO_URL },
      });
      renderWith(model.slug);
      await waitFor(() =>
        expect(generateButton().textContent).toContain(expected)
      );
      expect(generateButton().disabled).toBe(false);
    });
  }
});
