// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The Credits History and Feedback modals are URL-driven behavior wrappers
 * around fetch calls — these tests mount them open and assert the request
 * contracts (endpoint, type/cursor/rating payloads) and the gating rules
 * (Submit unlocks on text, tabs refetch) against a mocked fetch.
 */

vi.mock('@/core/i18n/navigation', () => ({
  Link: (props: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a {...props} />
  ),
  usePathname: () => '/home',
}));

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

const toastFn = vi.fn() as ReturnType<typeof vi.fn> & { error?: unknown };
vi.mock('sonner', () => ({
  toast: Object.assign(
    (...args: unknown[]) => toastFn(...args),
    { error: vi.fn() }
  ),
}));

const refreshCredits = vi.fn();
vi.mock('@/shared/contexts/app', () => ({
  useAppContext: () => ({
    credits: {
      balanceCredits: 120,
      heldCredits: 20,
      availableCredits: 100,
    },
    refreshCredits,
  }),
}));

const { CreditsHistoryModal } = await import(
  '@/shared/blocks/home/credits-history-modal'
);
const { FeedbackModal } = await import('@/shared/blocks/home/feedback-modal');

let container: HTMLDivElement;
let root: Root;
const fetchMock = vi.fn();

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  fetchMock.mockReset();
  refreshCredits.mockReset();
  toastFn.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

const jsonResponse = (payload: unknown) => ({
  json: async () => payload,
});

const flush = async () => {
  await act(async () => {
    await Promise.resolve();
  });
};

describe('CreditsHistoryModal', () => {
  const ledgerPage = {
    code: 0,
    data: {
      items: [
        {
          id: 'r1',
          kind: 'spent',
          credits: 170,
          createdAt: '2026-08-06T06:25:00.000Z',
          capability: 'image.t2i',
          modelId: 'gpt-image-2',
          scene: null,
          description: null,
        },
        {
          id: 'g1',
          kind: 'granted',
          credits: 12000,
          createdAt: '2026-08-06T02:45:00.000Z',
          capability: null,
          modelId: null,
          scene: 'subscription',
          description: null,
        },
        {
          id: 'r2',
          kind: 'spent',
          credits: 47,
          createdAt: '2026-08-06T01:00:00.000Z',
          capability: 'video.motion',
          modelId: 'kling-2-6-motion',
          modelName: 'Kling 2.6',
          scene: null,
          description: null,
        },
      ],
      nextCursor: null,
    },
  };

  it('fetches the All feed on open and renders both row shapes', async () => {
    fetchMock.mockResolvedValue(jsonResponse(ledgerPage));

    await act(async () => {
      root.render(<CreditsHistoryModal open onOpenChange={() => {}} />);
    });
    await flush();

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/user/get-credit-ledger',
      expect.objectContaining({ method: 'POST' })
    );
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      type: 'all',
    });
    expect(refreshCredits).toHaveBeenCalled();

    const text = document.body.textContent ?? '';
    // spent row: titleized model id, minus amount, unit line
    expect(text).toContain('GPT Image 2');
    // library display name wins over the titleized kebab id (LQW-200)
    expect(text).toContain('Kling 2.6');
    expect(text).not.toContain('Kling 2 6 Motion');
    expect(text).toContain('-170');
    expect(text).toContain('1 × 170 credits');
    // granted row: scene title, badge, plus amount
    expect(text).toContain('Subscription Refill');
    expect(text).toContain('Granted');
    expect(text).toContain('+12,000');
    // balance header shows available, thousands-formatted
    expect(text).toContain('100');
  });

  it('surfaces a retry when the first page fails, instead of the empty state', async () => {
    fetchMock
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(jsonResponse(ledgerPage));

    await act(async () => {
      root.render(<CreditsHistoryModal open onOpenChange={() => {}} />);
    });
    await flush();

    expect(document.body.textContent).toContain("Couldn't load your history");
    expect(document.body.textContent).not.toContain('Nothing here yet');

    const retry = [...document.querySelectorAll('button')].find(
      (el) => el.textContent === 'Retry'
    );
    await act(async () => {
      retry!.click();
    });
    await flush();

    expect(document.body.textContent).toContain('GPT Image 2');
    expect(document.body.textContent).not.toContain(
      "Couldn't load your history"
    );
  });

  it('refetches with the tab type and shows the per-tab empty state', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(ledgerPage))
      .mockResolvedValueOnce(
        jsonResponse({ code: 0, data: { items: [], nextCursor: null } })
      );

    await act(async () => {
      root.render(<CreditsHistoryModal open onOpenChange={() => {}} />);
    });
    await flush();

    const refunded = [...document.querySelectorAll('button')].find(
      (el) => el.textContent === 'Refunded'
    );
    expect(refunded).toBeTruthy();
    await act(async () => {
      refunded!.click();
    });
    await flush();

    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({
      type: 'refunded',
    });
    expect(document.body.textContent).toContain('Nothing here yet');
    expect(document.body.textContent).toContain('No refunds yet.');
  });
});

describe('FeedbackModal', () => {
  const typeInto = (textarea: HTMLTextAreaElement, value: string) => {
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLTextAreaElement.prototype,
      'value'
    )!.set!;
    setter.call(textarea, value);
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  };

  it('unlocks Submit on text (a face alone stays locked) and posts the form', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ code: 0, data: { ok: true } }));
    const onOpenChange = vi.fn();

    await act(async () => {
      root.render(<FeedbackModal open onOpenChange={onOpenChange} />);
    });

    const submit = [...document.querySelectorAll('button')].find(
      (el) => el.textContent === 'Submit'
    ) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);

    // picking a face alone must not unlock Submit
    const face = document.querySelector(
      'button[aria-label="Very happy"]'
    ) as HTMLButtonElement;
    await act(async () => {
      face.click();
    });
    expect(submit.disabled).toBe(true);

    const textarea = document.querySelector(
      'textarea'
    ) as HTMLTextAreaElement;
    await act(async () => {
      typeInto(textarea, '  great tool  ');
    });
    expect(submit.disabled).toBe(false);

    await act(async () => {
      submit.click();
    });
    await flush();

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/user/submit-feedback',
      expect.objectContaining({ method: 'POST' })
    );
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      content: 'great tool',
      rating: 'star-struck',
      page: '/home',
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
