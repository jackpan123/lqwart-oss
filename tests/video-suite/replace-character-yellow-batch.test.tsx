// @vitest-environment jsdom

/**
 * LQW-98: 尾巴。
 *
 * ① 角色图槽有货态 hover 三颗 Expand preview / Replace / Remove(Body 面与
 *    Kling O1 面共用一个声明);源视频槽仍四颗;lip-sync 图片主体仍四颗;
 * ② Body 面提示词可写区最小高 120、字号 15 / 行高 22,Clear Prompt 空时仍禁用;
 *    motion-sync 提示词仍是缺省 100、13 / 20;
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
import { REPLACE_CHARACTER_MODEL_DECOR } from '@/shared/blocks/image-suite/video-decor';
import { videoToolBySlug } from '@/shared/blocks/video-suite/data';
import {
  resolveVideoFields,
  videoUploadRejection,
} from '@/shared/blocks/video-suite/model-fields';
import type { VideoField } from '@/shared/blocks/video-suite/types';

vi.mock('@/core/i18n/navigation', () => ({
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock('@/shared/contexts/app', () => ({
  useAppContext: () => ({
    user: { id: 'lqw-98-test-user' },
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
  sniffVideoMeta: vi.fn(async () => ({ seconds: 5, width: 1280, height: 720 })),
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

const WAN_REPLACE = {
  ...POOL_BASE,
  slug: 'wan-animate-replace',
  name: 'Replace Character',
  credits: 100,
  unit: 'second',
  routeSlug: 'house-replace-character-body',
};

const KLING_O1_REPLACE = {
  ...POOL_BASE,
  slug: 'kling-o1-replace',
  name: 'Kling O1',
  credits: 100,
  unit: 'second',
  routeSlug: 'kling-O1',
  order: 1,
};

const KLING_MOTION = {
  ...POOL_BASE,
  slug: 'kling-v3-motion',
  name: 'Kling 3.0',
  credits: 195,
  unit: 'second',
  routeSlug: 'kling-v3',
};

const TOOL = videoToolBySlug('replace-character')!;
const MOTION_TOOL = videoToolBySlug('motion-sync')!;

const IMAGE_URL = 'https://media.example.com/test/crane.png';
const VIDEO_URL = 'https://media.example.com/test/source.mp4';

const fieldsOf = (slug: string): VideoField[] =>
  resolveVideoFields(TOOL, '', {
    ...REPLACE_CHARACTER_MODEL_DECOR[slug],
    slug,
  });

function fieldOf<K extends VideoField['kind']>(
  slug: string,
  kind: K
): Extract<VideoField, { kind: K }> {
  const field = fieldsOf(slug).find((entry) => entry.kind === kind);
  if (!field) throw new Error(`${slug} has no ${kind}`);
  return field as Extract<VideoField, { kind: K }>;
}

/** 各有货槽 hover 钮排(按 DOM 序:源视频槽在前、角色图槽在后)。 */
const hoverBars = (): HTMLElement[] =>
  screen
    .queryAllByRole('button', { name: 'Remove' })
    .map((button) => button.parentElement!);

const labelsOf = (bar: HTMLElement | undefined) =>
  Array.from(bar?.querySelectorAll('button') ?? []).map(
    (button) => button.getAttribute('aria-label') ?? ''
  );

beforeEach(() => {
  window.localStorage.clear();
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({ ok: false, json: async () => ({}) })
  );
  window.history.replaceState = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('角色图槽 hover 三颗(账本 4-5)', () => {
  it('声明:Body 面与 Kling O1 面的角色图槽都是 preview / replace / remove', () => {
    for (const slug of ['wan-animate-replace', 'kling-o1-replace']) {
      expect(fieldOf(slug, 'pickerUpload').filledActions).toEqual([
        'preview',
        'replace',
        'remove',
      ]);
    }
  });

  for (const model of [WAN_REPLACE, KLING_O1_REPLACE]) {
    it(`${model.slug}:角色图槽三颗,源视频槽仍四颗`, async () => {
      saveVideoDraft('replace-character', {
        input: { imageUrl: IMAGE_URL, videoUrl: VIDEO_URL },
      });
      render(
        <VideoWorkbench
          tool={TOOL}
          models={[WAN_REPLACE, KLING_O1_REPLACE] as never}
          activeSlug={model.slug}
        />
      );
      await waitFor(() => expect(hoverBars()).toHaveLength(2));
      const bars = hoverBars().map(labelsOf);
      expect(bars).toContainEqual(['Expand preview', 'Replace', 'Remove']);
      expect(bars).toContainEqual([
        'Expand preview',
        'Upload',
        'History',
        'Remove',
      ]);
    });
  }

  it('Replace 点的是角色图槽的隐藏 image input', async () => {
    saveVideoDraft('replace-character', { input: { imageUrl: IMAGE_URL } });
    render(
      <VideoWorkbench
        tool={TOOL}
        models={[WAN_REPLACE] as never}
        activeSlug="wan-animate-replace"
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
});

describe('Body 面提示词可写区(账本 5-2)', () => {
  it('声明只在 Body 面 prompt 上', () => {
    expect(fieldOf('wan-animate-replace', 'prompt').inputSize).toBe('lg');
    expect(
      fieldsOf('kling-o1-replace').some((field) => field.kind === 'prompt')
    ).toBe(false);
    expect(JSON.stringify(MOTION_TOOL)).not.toContain('"inputSize"');
    expect(JSON.stringify(videoToolBySlug('lip-sync'))).not.toContain(
      '"inputSize"'
    );
    expect(JSON.stringify(videoToolBySlug('modify-video'))).not.toContain(
      '"inputSize"'
    );
  });

  it('Body 面:最小高 120、15 / 22、占位句不变;Clear Prompt 空时仍禁用', async () => {
    render(
      <VideoWorkbench
        tool={TOOL}
        models={[WAN_REPLACE] as never}
        activeSlug="wan-animate-replace"
      />
    );
    const editor = await screen.findByRole('textbox', { name: 'Prompt' });
    expect(editor.getAttribute('style')).toMatch(/min-height:\s*120px/);
    expect(editor.className).toContain('text-[15px]');
    expect(editor.className).toContain('leading-[22px]');
    expect(editor.className).not.toContain('text-[13px]');
    expect(document.body.innerHTML).toContain(
      'Describe the new character or traits to preserve.'
    );
    const clear = screen.getByRole('button', {
      name: 'Clear Prompt',
    }) as HTMLButtonElement;
    expect(clear.disabled).toBe(true);
  });

  it('motion-sync 提示词仍是缺省 100、13 / 20', async () => {
    render(
      <VideoWorkbench
        tool={MOTION_TOOL}
        models={[KLING_MOTION] as never}
        activeSlug="kling-v3-motion"
      />
    );
    const [editor] = await screen.findAllByRole('textbox', { name: 'Prompt' });
    expect(editor.getAttribute('style')).toMatch(/min-height:\s*100px/);
    expect(editor.className).toContain('text-[13px]');
    expect(editor.className).toContain('leading-[20px]');
  });
});

describe('Kling O1 面源片边长闸(账本 3-7 尾巴)', () => {
  it('声明:Kling O1 面 720–2160,Body 面不加', () => {
    const kling = fieldOf('kling-o1-replace', 'videoUpload');
    expect([kling.minSide, kling.maxSide]).toEqual([720, 2160]);
    expect(kling.historySuffix).toBe('3s–10s');
    const body = fieldOf('wan-animate-replace', 'videoUpload');
    expect([body.minSide ?? null, body.maxSide ?? null]).toEqual([null, null]);
  });

  it('854×480 的片:Kling O1 面拒收出设计稿原话,Body 面放行', () => {
    const meta = { seconds: 5, width: 854, height: 480 };
    expect(
      videoUploadRejection(fieldOf('kling-o1-replace', 'videoUpload'), meta)
    ).toBe('Resolution too low (854×480). Each side must be at least 720px.');
    expect(
      videoUploadRejection(fieldOf('wan-animate-replace', 'videoUpload'), meta)
    ).toBeNull();
  });

  it('长边 2200 的片:Kling O1 面拒收;恰好 2160 放行', () => {
    expect(
      videoUploadRejection(fieldOf('kling-o1-replace', 'videoUpload'), {
        seconds: 5,
        width: 2200,
        height: 1080,
      })
    ).toBe('Resolution too high (2200×1080). Each side must be at most 2160px.');
    expect(
      videoUploadRejection(fieldOf('kling-o1-replace', 'videoUpload'), {
        seconds: 5,
        width: 2160,
        height: 1080,
      })
    ).toBeNull();
  });
});
