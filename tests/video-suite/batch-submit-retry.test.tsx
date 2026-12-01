// @vitest-environment jsdom

/**
 * LQW-209:视频工作台多单连发(这里用 Dub Video 两种语言 = 同 formId 两单)
 * 第二单偶发 Worker 503(Cloudflare HTML 错误页,响应体不是 JSON)。
 *
 * - 503 一次后 200:两单都受理;两单 Idempotency-Key 不同,重试沿用本单的键;
 * - 连续失败超过重试上限(2 次):该单报「Submit failed」,第一单已受理不受影响;
 * - 429 rate_limited 按 retryAfterMs 退避后同键重发;
 * - 非瞬时错误(400 validation)不重试,单单提交路径行为不变。
 *
 * 退避与同 formId 最小间隔走真实时钟(runPacedSubmissions 未注入假时钟),
 * 用例按真实等待放宽 timeout。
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
import { videoToolBySlug } from '@/shared/blocks/video-suite/data';
import { sniffVideoMeta } from '@/shared/lib/video-duration';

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

type Reply = { status: number; json: () => Promise<unknown> };
const accepted = (jobId: string): Reply => ({
  status: 200,
  json: async () => ({ success: true, data: { jobId, state: 'ACCEPTED' } }),
});
/** Worker exceeded resource limits:Cloudflare 的 HTML 错误页。 */
const workerHtml503: Reply = {
  status: 503,
  json: async () => {
    throw new SyntaxError("Unexpected token '<', \"<!DOCTYPE \"... is not valid JSON");
  },
};

const fetchMock = vi.fn();
const replies: Reply[] = [];
const sentAt: number[] = [];

const generateButton = () =>
  screen
    .getAllByRole('button')
    .find((node) => node.textContent?.includes('Generate'))! as HTMLButtonElement;

const submitCalls = () =>
  fetchMock.mock.calls.filter(([url]) =>
    String(url).includes('/api/forms/creations/')
  ) as [string, RequestInit][];

const keysSent = () =>
  submitCalls().map(
    ([, init]) => (init.headers as Record<string, string>)['Idempotency-Key']
  );

async function generate(languages: string[]) {
  saveVideoDraft('dub-video', {
    input: {
      videoUrl: VIDEO_URL,
      toolParams: { targetLanguage: languages, lipSync: false },
    },
  });
  render(<VideoWorkbench tool={TOOL} toolModel={TOOL_MODEL as never} />);
  await waitFor(() =>
    expect(generateButton().textContent).toContain(
      String(89 * 10 * languages.length)
    )
  );
  await act(async () => {
    fireEvent.click(generateButton());
  });
}

beforeEach(() => {
  window.localStorage.clear();
  replies.length = 0;
  sentAt.length = 0;
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: unknown) => {
    if (String(url).includes('/api/forms/creations/')) {
      sentAt.push(Date.now());
      const next = replies.shift();
      if (!next) throw new Error('unexpected extra submission');
      return next;
    }
    return { ok: false, status: 404, json: async () => ({}) };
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

describe('视频工作台批量提交重试(LQW-209)', () => {
  it('第二单首次 503(HTML)、第二次 200:两单都受理,键各不同、重试沿用本单键', async () => {
    replies.push(accepted('job-1'), workerHtml503, accepted('job-2'));
    await generate(['ja', 'es']);
    await waitFor(() => expect(submitCalls()).toHaveLength(3), {
      timeout: 8000,
    });
    const [k1, k2, k2retry] = keysSent();
    expect(k1).not.toBe(k2);
    expect(k2retry).toBe(k2);
    // 同 formId 相邻两单之间保留最小间隔。
    expect(sentAt[1] - sentAt[0]).toBeGreaterThanOrEqual(1000);
    // 全部受理:提交条不报错。
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByText(/Submit failed/)).toBeNull();
  }, 15000);

  it('第二单连续 503 超过重试上限:该单报 Submit failed,第一单已受理不再重发', async () => {
    replies.push(accepted('job-1'), workerHtml503, workerHtml503, workerHtml503);
    await generate(['ja', 'es']);
    await waitFor(() => expect(submitCalls()).toHaveLength(3 + 1), {
      timeout: 12000,
    });
    const keys = keysSent();
    expect(new Set(keys.slice(1)).size).toBe(1);
    expect(keys[0]).not.toBe(keys[1]);
    expect(
      await screen.findByText(
        'Submit failed. Please try again.',
        {},
        { timeout: 3000 }
      )
    ).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(submitCalls()).toHaveLength(4);
  }, 25000);

  it('429 rate_limited:按 retryAfterMs 退避后同键重发', async () => {
    replies.push(
      accepted('job-1'),
      {
        status: 429,
        json: async () => ({
          success: false,
          error: {
            code: 'rate_limited',
            message: 'too many submissions, slow down',
            retryable: true,
            retryAfterMs: 2000,
          },
        }),
      },
      accepted('job-2')
    );
    await generate(['ja', 'es']);
    await waitFor(() => expect(submitCalls()).toHaveLength(3), {
      timeout: 8000,
    });
    const keys = keysSent();
    expect(keys[2]).toBe(keys[1]);
    expect(sentAt[2] - sentAt[1]).toBeGreaterThanOrEqual(1900);
  }, 15000);

  it('单单提交遇 400 validation:不重试,原样报服务端的话', async () => {
    replies.push({
      status: 400,
      json: async () => ({
        success: false,
        error: { code: 'validation', message: 'invalid form input' },
      }),
    });
    await generate(['ja']);
    expect(
      await screen.findByText('invalid form input', {}, { timeout: 3000 })
    ).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(submitCalls()).toHaveLength(1);
  }, 10000);
});
