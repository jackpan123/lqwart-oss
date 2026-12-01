// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * LQW-203: the topbar only shows entries that are real — no Rewards gift with
 * a hard-coded red dot, no What's New / Help Center items that only toast.
 */

vi.mock('@/core/i18n/navigation', () => ({
  Link: (props: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a {...props} />
  ),
}));

const EN: Record<string, string> = {
  help: 'Help',
  feedback: 'Feedback',
  email_us: 'Email Us',
  terms_policies: 'Terms & Policies',
};
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => EN[key] ?? key,
}));

vi.mock('sonner', () => ({ toast: vi.fn() }));

const { HelpMenu } = await import('@/shared/blocks/home/help-menu');

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

describe('topbar truthful entries', () => {
  it('Help menu lists Feedback and Terms & Policies (Email Us only when a support address is set)', async () => {
    await act(async () => {
      root.render(<HelpMenu onOpenFeedback={() => {}} />);
    });
    const trigger = container.querySelector('button') as HTMLButtonElement;
    await act(async () => {
      trigger.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
      );
    });
    const items = Array.from(
      document.body.querySelectorAll('[role="menuitem"]')
    ).map((el) => el.textContent?.trim());
    expect(items.slice(0, 2)).toEqual(['Feedback', 'Terms & Policies']);
    expect(items).not.toContain('Email Us');
    expect(items.join('|')).not.toMatch(/What's New|Help Center/);
    expect(trigger.textContent).toContain('Help');
  });

  it('Help menu renders no social row while no official links exist', async () => {
    await act(async () => {
      root.render(<HelpMenu onOpenFeedback={() => {}} />);
    });
    const trigger = container.querySelector('button') as HTMLButtonElement;
    await act(async () => {
      trigger.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
      );
    });
    for (const label of ['Twitter', 'Discord', 'YouTube', 'Instagram']) {
      expect(document.body.querySelector(`[aria-label="${label}"]`)).toBeNull();
    }
    expect(document.body.querySelector('.h-px')).toBeNull();
  });

  it('app-topbar no longer renders the Rewards gift button', () => {
    const src = readFileSync('src/shared/blocks/home/app-topbar.tsx', 'utf8');
    expect(src).not.toContain('aria-label="Rewards"');
    expect(src).not.toContain('OaGift');
  });
});
