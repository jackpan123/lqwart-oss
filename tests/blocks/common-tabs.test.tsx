// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Tabs } from '@/shared/blocks/common/tabs';

const push = vi.fn();
vi.mock('@/core/i18n/navigation', () => ({ useRouter: () => ({ push }) }));

const mk = (active: string) => [
  { name: 'all', title: 'All', url: '/c?tab=all', is_active: active === 'all' },
  {
    name: 'spent',
    title: 'Spent',
    url: '/c?tab=spent',
    is_active: active === 'spent',
  },
];

afterEach(() => {
  cleanup();
  push.mockReset();
});

describe('Tabs', () => {
  it('挂载不 push', () => {
    render(<Tabs tabs={mk('all')} />);
    expect(push).not.toHaveBeenCalled();
  });

  it('点另一个页签 push 它的 url', () => {
    render(<Tabs tabs={mk('all')} />);
    const t = screen.getByRole('tab', { name: 'Spent' });
    fireEvent.mouseDown(t);
    fireEvent.click(t);
    expect(push).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith('/c?tab=spent');
  });

  it('新的 is_active 重渲染:选中项跟着变,不 push', () => {
    const { rerender } = render(<Tabs tabs={mk('all')} />);
    rerender(<Tabs tabs={mk('spent')} />);
    expect(
      screen.getByRole('tab', { name: 'Spent' }).getAttribute('data-state')
    ).toBe('active');
    expect(push).not.toHaveBeenCalled();
  });
});
