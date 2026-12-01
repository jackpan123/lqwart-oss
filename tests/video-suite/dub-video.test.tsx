// @vitest-environment jsdom

/**
 * Dub Video 工具页(LQW-110)的面板行为:
 *
 * ① 左栏三节:上传(无 Model 行)→ Target language (0/M) → Lip Sync;空态钮灰无数字;
 *    其余十五面互不相同);侧板宽 360、贴锚右缘 + 8;
 * ③ 选中项恒按列表顺序排,芯片带 `Remove <Label>`;All language 全选 / 全清;Esc 关;
 * ④ 价签 = P × max(ceil(秒), 10) × 语言数;每种语言一单,toolParams 正确、键不同;
 * ⑤ 探不出秒数:不许提交、不按上限报价。
 */
import type { ReactNode } from 'react';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { saveVideoDraft } from '@/shared/blocks/image-suite/creation-memory';
import { videoToolBySlug } from '@/shared/blocks/video-suite/data';
import {
  orderLanguagePicks,
  toggleAllLanguages,
} from '@/shared/blocks/video-suite/fields';
import { DUB_LANGUAGES } from '@/shared/contracts/dub-languages';
import { sniffVideoMeta } from '@/shared/lib/video-duration';
import { MEDIA_UPLOAD_MAX_BYTES, MEDIA_UPLOAD_MAX_MB } from '@/shared/lib/upload-limits';

vi.mock('@/core/i18n/navigation', () => ({
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock('@/shared/contexts/app', () => ({
  useAppContext: () => ({
    user: { id: 'dub-video-test-user' },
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

const TOOL = videoToolBySlug('dub-video')!;
const TOOL_MODEL = {
  slug: 'heygen-translate',
  name: 'HeyGen Translate',
  credits: 89,
  unit: 'second',
};
const VIDEO_URL = 'https://media.example.com/test/talk.mp4';
const M = DUB_LANGUAGES.length;

const fetchMock = vi.fn();
let jobSeq = 0;

const generateButton = () =>
  screen
    .getAllByRole('button')
    .find((node) => node.textContent?.includes('Generate'))! as HTMLButtonElement;

const submitCalls = () =>
  fetchMock.mock.calls.filter(([url]) =>
    String(url).includes('/api/forms/creations/')
  ) as [string, RequestInit][];

const renderDub = () =>
  render(<VideoWorkbench tool={TOOL} toolModel={TOOL_MODEL as never} />);

const openPanel = () =>
  fireEvent.click(
    screen.getByRole('button', { name: 'Choose target languages' })
  );

const panel = () => screen.getByRole('dialog', { name: 'Target language' });

const rowOf = (label: string) =>
  within(panel())
    .getAllByRole('button')
    .find((node) => node.textContent === label)!;

beforeEach(() => {
  window.localStorage.clear();
  jobSeq = 0;
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: unknown) => {
    if (String(url).includes('/api/forms/creations/')) {
      jobSeq += 1;
      return {
        ok: true,
        json: async () => ({
          success: true,
          data: { jobId: `job-dub-${jobSeq}`, state: 'ACCEPTED' },
        }),
      };
    }
    return { ok: false, json: async () => ({}) };
  });
  vi.stubGlobal('fetch', fetchMock);
  window.history.replaceState = vi.fn();
  vi.mocked(sniffVideoMeta).mockReset();
  vi.mocked(sniffVideoMeta).mockResolvedValue({
    seconds: 7.2,
    width: 1280,
    height: 720,
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Dub Video 数据声明', () => {
  it('单模型面、无 modelCard / count / tutorials,三件字段', () => {
    expect(TOOL.capability).toBe('video.dub');
    expect(TOOL.needs).toEqual(['video']);
    expect(TOOL.modelName).toBeUndefined();
    expect(TOOL.count).toBeUndefined();
    expect(TOOL.tutorials).toBeUndefined();
    expect(TOOL.minBillableSeconds).toBe(10);
    expect(TOOL.fields.map((field) => field.kind)).toEqual([
      'videoUpload',
      'languagePicker',
      'switchRow',
    ]);
    const upload = TOOL.fields[0];
    expect(upload).toMatchObject({
      title: 'Choose a video to dub',
      hint: `MP4, MOV — up to ${MEDIA_UPLOAD_MAX_MB}MB, 3 min`,
      height: 144,
      maxDurationSeconds: 180,
      maxFileBytes: MEDIA_UPLOAD_MAX_BYTES,
    });
  });

  it('选中项恒按列表顺序;All language 全选 / 全清', () => {
    const options = DUB_LANGUAGES.map(({ code }) => ({ value: code }));
    expect(orderLanguagePicks(options, ['es', 'ja'])).toEqual(['ja', 'es']);
    expect(orderLanguagePicks(options, ['pa', 'fr'])).toEqual(['fr']);
    expect(toggleAllLanguages(options, ['ja'])).toHaveLength(M);
    expect(
      toggleAllLanguages(
        options,
        options.map((option) => option.value)
      )
    ).toEqual([]);
  });
});

describe('Dub Video 面板', () => {
  it('空态:左栏文本序列、无 Model 行、accept、Lip Sync 默认 On、灰钮无数字无提示', () => {
    renderDub();
    const text = document.querySelector('main')!.textContent!;
    const order = [
      'Choose a video to dub',
      `MP4, MOV — up to ${MEDIA_UPLOAD_MAX_MB}MB, 3 min`,
      `Target language (0/${M})`,
      'Choose language',
      'Lip Sync',
      'Generate',
    ].map((needle) => text.indexOf(needle));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(screen.queryByText('Model')).toBeNull();
    expect(
      document.querySelector('input[type="file"]')!.getAttribute('accept')
    ).toBe('.mp4,.mov,.qt');
    const lip = screen.getByRole('switch', { name: 'Lip Sync' });
    expect(lip.getAttribute('aria-checked')).toBe('true');
    expect(generateButton().disabled).toBe(true);
    expect(generateButton().textContent).not.toMatch(/\d/);
    expect(screen.queryByText(/to continue\./)).toBeNull();
  });

  it('侧板:行序、底部灰字、宽 360;图标分组', () => {
    renderDub();
    openPanel();
    const dialog = panel();
    expect(dialog.style.width).toBe('360px');
    expect(dialog.style.top).toBe('2rem');
    expect(
      within(dialog).getByRole('heading').textContent
    ).toBe(`Target language (0/${M})`);
    const rows = Array.from(
      dialog.querySelectorAll<HTMLElement>('[data-language-row]')
    );
    expect(rows.map((row) => row.textContent)).toEqual(
      DUB_LANGUAGES.map((language) => language.label)
    );
    expect(within(dialog).getByText('All language')).toBeTruthy();
    expect(
      within(dialog).getByText('More languages will be added.')
    ).toBeTruthy();
    expect(dialog.textContent).not.toMatch(/Punjabi|Sindhi/);

    const svgOf = (code: string) =>
      dialog
        .querySelector(`[data-language-row="${code}"] svg`)!
        .outerHTML;
    // 地球:Spanish (Latin America) 与 Arabic 同一颗。
    expect(svgOf('es_419')).toBe(svgOf('ar'));
    // 五种印度语言共用一面印度旗。
    const india = ['ta', 'ml', 'kn', 'gu', 'hi'].map(svgOf);
    expect(new Set(india).size).toBe(1);
    // 其余十五面各不相同,也不与地球 / 印度旗撞。
    const rest = DUB_LANGUAGES.map(({ code }) => code).filter(
      (code) => !['es_419', 'ar', 'ta', 'ml', 'kn', 'gu', 'hi'].includes(code)
    );
    expect(rest).toHaveLength(15);
    const all = new Set([...rest.map(svgOf), svgOf('ar'), india[0]]);
    expect(all.size).toBe(17);
    for (const code of DUB_LANGUAGES.map((language) => language.code)) {
      expect(
        dialog
          .querySelector(`[data-language-row="${code}"] svg`)!
          .getAttribute('aria-hidden')
      ).toBe('true');
    }
  });

  it('芯片按列表顺序(先点 Spanish 再点 Japanese → Japanese 在前),删除钮减一', () => {
    renderDub();
    openPanel();
    fireEvent.click(rowOf('Spanish'));
    fireEvent.click(rowOf('Japanese'));
    expect(within(panel()).getByRole('heading').textContent).toBe(
      `Target language (2/${M})`
    );
    fireEvent.click(within(panel()).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText(`Target language (2/${M})`)).toBeTruthy();
    expect(screen.queryByText('Choose language')).toBeNull();
    const chips = Array.from(
      document.querySelectorAll<HTMLElement>('[data-language-chip]')
    );
    expect(chips.map((chip) => chip.dataset.languageChip)).toEqual([
      'ja',
      'es',
    ]);
    expect(screen.getByRole('button', { name: 'Remove Japanese' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Remove Spanish' }));
    expect(screen.getByText(`Target language (1/${M})`)).toBeTruthy();
    expect(document.querySelectorAll('[data-language-chip]')).toHaveLength(1);
  });

  it('All language 全选 → (M/M),再点全清 → (0/M) 回到 Choose language;Esc 关侧板', () => {
    renderDub();
    fireEvent.click(screen.getByText('Choose language'));
    fireEvent.click(rowOf('All language'));
    expect(within(panel()).getByRole('heading').textContent).toBe(
      `Target language (${M}/${M})`
    );
    fireEvent.click(rowOf('All language'));
    expect(within(panel()).getByRole('heading').textContent).toBe(
      `Target language (0/${M})`
    );
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('Choose language')).toBeTruthy();
  });

  it('源片 + 两种语言:价签 = 89 × max(ceil(7.2), 10) × 2;没选语言仍灰无数字', async () => {
    saveVideoDraft('dub-video', { input: { videoUrl: VIDEO_URL } });
    renderDub();
    await waitFor(() => expect(sniffVideoMeta).toHaveBeenCalled());
    await act(async () => {});
    // 只有源片、没选语言:灰、无数字。
    expect(generateButton().disabled).toBe(true);
    expect(generateButton().textContent).not.toMatch(/\d/);

    openPanel();
    fireEvent.click(rowOf('Japanese'));
    fireEvent.click(rowOf('Spanish'));
    await waitFor(() =>
      expect(generateButton().textContent).toContain(
        String(89 * 10 * 2)
      )
    );
    expect(generateButton().disabled).toBe(false);
    // 加 French:× 3;关 Lip Sync 价不变。
    fireEvent.click(rowOf('French'));
    expect(generateButton().textContent).toContain(
      String(89 * 10 * 3)
    );
    fireEvent.click(rowOf('French'));
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.click(screen.getByRole('switch', { name: 'Lip Sync' }));
    expect(screen.getByText('Off')).toBeTruthy();
    expect(generateButton().textContent).toContain(
      String(89 * 10 * 2)
    );
  });

  it('草稿恢复(芯片顺序 + Lip Sync Off);Generate 每种语言一单,键不同、提交体正确', async () => {
    saveVideoDraft('dub-video', {
      input: {
        videoUrl: VIDEO_URL,
        toolParams: { targetLanguage: ['es', 'ja'], lipSync: false },
      },
    });
    renderDub();
    await waitFor(() =>
      expect(generateButton().textContent).toContain(
        String(89 * 10 * 2)
      )
    );
    expect(
      Array.from(
        document.querySelectorAll<HTMLElement>('[data-language-chip]')
      ).map((chip) => chip.dataset.languageChip)
    ).toEqual(['ja', 'es']);
    expect(
      screen.getByRole('switch', { name: 'Lip Sync' }).getAttribute('aria-checked')
    ).toBe('false');

    await act(async () => {
      fireEvent.click(generateButton());
    });
    // 同 formId 两单之间留足服务端最小间隔(LQW-209,~1.1s 真实等待)。
    await waitFor(() => expect(submitCalls()).toHaveLength(2), {
      timeout: 3000,
    });
    const calls = submitCalls();
    for (const [url] of calls) {
      expect(url).toBe(
        `/api/forms/creations/${encodeURIComponent('dub-video:heygen-translate')}`
      );
    }
    const keys = calls.map(
      ([, init]) => (init.headers as Record<string, string>)['Idempotency-Key']
    );
    expect(new Set(keys).size).toBe(2);
    const bodies = calls.map(
      ([, init]) =>
        (JSON.parse(init.body as string) as { input: Record<string, unknown> })
          .input
    );
    expect(
      bodies.map(
        (input) => (input.toolParams as Record<string, unknown>).targetLanguage
      )
    ).toEqual(['ja', 'es']);
    for (const input of bodies) {
      expect(input).toMatchObject({
        tool: 'dub-video',
        videoUrl: VIDEO_URL,
        duration: 10,
      });
      expect((input.toolParams as Record<string, unknown>).lipSync).toBe(false);
      for (const key of ['resolution', 'aspectRatio', 'imageUrl', 'audioUrl']) {
        expect(input).not.toHaveProperty(key);
      }
    }
  });

  it('探不出秒数:不许提交、不按上限报价,钮下报 Video duration is required.', async () => {
    vi.mocked(sniffVideoMeta).mockResolvedValue(null);
    const originalSrc = Object.getOwnPropertyDescriptor(
      HTMLMediaElement.prototype,
      'src'
    );
    Object.defineProperty(HTMLMediaElement.prototype, 'src', {
      configurable: true,
      set(this: HTMLMediaElement) {
        queueMicrotask(() => this.dispatchEvent(new Event('loadedmetadata')));
      },
      get() {
        return '';
      },
    });
    try {
      saveVideoDraft('dub-video', {
        input: {
          videoUrl: VIDEO_URL,
          toolParams: { targetLanguage: ['ja'], lipSync: true },
        },
      });
      renderDub();
      await waitFor(() =>
        expect(screen.getByText('Video duration is required.')).toBeTruthy()
      );
      expect(generateButton().disabled).toBe(true);
      expect(generateButton().textContent).not.toMatch(/\d/);
      fireEvent.click(generateButton());
      expect(submitCalls()).toHaveLength(0);
    } finally {
      if (originalSrc) {
        Object.defineProperty(HTMLMediaElement.prototype, 'src', originalSrc);
      }
    }
  });
});
