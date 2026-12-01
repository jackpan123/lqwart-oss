// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ModeTabs } from '@/shared/blocks/image-suite/fields';

vi.mock('@/core/i18n/navigation', () => ({
  Link: ({
    href,
    children,
    ...props
  }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

const OPTIONS = [
  {
    value: 'create',
    label: 'Create Image',
    href: '/suite/create-image/seedream-4-5',
  },
  {
    value: 'variations',
    label: 'Image Variations',
    href: '/suite/image-variations/gpt-image-2',
  },
];

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe('ModeTabs zero-navigation clicks', () => {
  it('does not bubble a handled left click to the global route loader', () => {
    const onChange = vi.fn();
    const globalClick = vi.fn();
    // Production may register React delegation and NextTopLoader on the same
    // event target. stopPropagation alone does not stop a later listener on
    // that target, so mirror that ordering on the React root container.
    container.addEventListener('click', globalClick);

    act(() =>
      root.render(
        <ModeTabs options={OPTIONS} active="variations" onChange={onChange} />
      )
    );

    const createTab = container.querySelector<HTMLAnchorElement>(
      '[role="tab"][aria-selected="false"]'
    );
    if (!createTab) throw new Error('Create Image tab was not rendered');

    act(() => createTab.click());

    expect(onChange).toHaveBeenCalledWith('create');
    expect(globalClick).not.toHaveBeenCalled();
    container.removeEventListener('click', globalClick);
  });

  it('leaves modified clicks to the native link behavior', () => {
    const onChange = vi.fn();
    const globalClick = vi.fn();
    container.addEventListener('click', globalClick);

    act(() =>
      root.render(
        <ModeTabs options={OPTIONS} active="variations" onChange={onChange} />
      )
    );

    const createTab = container.querySelector<HTMLAnchorElement>(
      '[role="tab"][aria-selected="false"]'
    );
    if (!createTab) throw new Error('Create Image tab was not rendered');

    act(() =>
      createTab.dispatchEvent(
        new MouseEvent('click', {
          bubbles: true,
          cancelable: true,
          ctrlKey: true,
        })
      )
    );

    expect(onChange).not.toHaveBeenCalled();
    expect(globalClick).toHaveBeenCalledOnce();
    container.removeEventListener('click', globalClick);
  });
});
