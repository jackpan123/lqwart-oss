// @vitest-environment jsdom
import { useEffect } from 'react';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { SuiteShell } from '@/shared/blocks/image-suite/suite-shell';

const viewport = vi.hoisted(() => ({ mobile: true }));
vi.mock('@/shared/hooks/use-mobile', () => ({
  useIsMobile: () => viewport.mobile,
}));
vi.mock('@/shared/blocks/image-suite/suite-domain-nav', () => ({
  SuiteDomainNav: () => <nav aria-label="Creation domains" />,
}));
afterEach(() => {
  cleanup();
  localStorage.clear();
  viewport.mobile = true;
});

const content = {
  left: (
    <label>
      Prompt
      <input defaultValue="Preserve this draft" />
    </label>
  ),
  right: <button>Open real asset</button>,
  domain: 'video' as const,
  mobileForm: true,
};

it('keeps the desktop width preference while moving assets into the mobile overlay', async () => {
  localStorage.setItem('lqwart:suite:left-pane-width', '640');
  viewport.mobile = false;
  const { rerender } = render(<SuiteShell {...content} />);
  expect(screen.getByRole('separator').getAttribute('aria-valuenow')).toBe(
    '640'
  );
  fireEvent.keyDown(screen.getByRole('separator'), { key: 'ArrowRight' });
  expect(localStorage.getItem('lqwart:suite:left-pane-width')).toBe('656');
  viewport.mobile = true;
  rerender(<SuiteShell {...content} />);
  expect(screen.queryByRole('separator')).toBeNull();
  expect(
    screen.queryByRole('navigation', { name: 'Creation domains' })
  ).toBeNull();
  expect(screen.queryByRole('button', { name: 'Open real asset' })).toBeNull();
  const entry = screen.getByRole('button', { name: 'View creations' });
  entry.focus();
  fireEvent.click(entry);
  expect(document.activeElement).toBe(entry);
  expect(
    screen
      .getByRole('dialog', { name: 'Creations' })
      .contains(screen.getByRole('button', { name: 'Open real asset' }))
  ).toBe(true);
  const close = screen.getByRole('button', { name: /^Close$/ });
  act(() => close.focus());
  fireEvent.click(close);
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(document.body));
  viewport.mobile = false;
  rerender(<SuiteShell {...content} />);
  expect(screen.getByRole('separator').getAttribute('aria-valuenow')).toBe(
    '656'
  );
  expect((screen.getByLabelText('Prompt') as HTMLInputElement).value).toBe(
    'Preserve this draft'
  );
});

it('keeps the observed non-modal focus and Escape contract, and closes on the backdrop', async () => {
  render(<SuiteShell {...content} />);
  const entry = screen.getByRole('button', { name: 'View creations' });
  act(() => entry.focus());
  fireEvent.click(entry);
  expect(document.activeElement).toBe(entry);
  expect(screen.getByRole('dialog').hasAttribute('aria-modal')).toBe(false);
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.getByRole('dialog')).toBeTruthy();
  const prompt = screen.getByLabelText('Prompt');
  act(() => prompt.focus());
  await waitFor(() => expect(document.activeElement).toBe(prompt));
  expect(screen.getByRole('dialog')).toBeTruthy();
  fireEvent.click(screen.getByTestId('creations-backdrop'));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect((prompt as HTMLInputElement).value).toBe('Preserve this draft');
});

it('leaves an unverified creation surface in its existing layout', () => {
  render(<SuiteShell {...content} mobileForm={false} />);
  expect(screen.getByRole('separator')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Open real asset' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'View creations' })).toBeNull();
});

it('keeps live asset observers and selection mounted across drawer open and close', () => {
  const mount = vi.fn();
  const unmount = vi.fn();
  function LiveAssets() {
    useEffect(() => {
      mount();
      return unmount;
    }, []);
    return (
      <label>
        Keep selected
        <input type="checkbox" />
      </label>
    );
  }
  render(<SuiteShell {...content} right={<LiveAssets />} />);
  expect(mount).toHaveBeenCalledTimes(1);
  const open = () =>
    fireEvent.click(screen.getByRole('button', { name: 'View creations' }));
  open();
  fireEvent.click(screen.getByLabelText('Keep selected'));
  fireEvent.click(screen.getByRole('button', { name: /^Close$/ }));
  expect(unmount).not.toHaveBeenCalled();
  open();
  expect(
    (screen.getByLabelText('Keep selected') as HTMLInputElement).checked
  ).toBe(true);
  expect(mount).toHaveBeenCalledTimes(1);
});
