// @vitest-environment happy-dom
import React from 'react';
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ query: '' }));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(state.query),
}));
const { UtmCapture } = await import('@/shared/blocks/common/utm-capture');
beforeEach(() => {
  state.query = '';
  document.cookie =
    'utm_source=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
  window.history.replaceState(null, '', '/blog/product-ad-video-recipes');
});
afterEach(cleanup);

describe('signup source capture across client navigation', () => {
  it('captures an internal tutorial link after the root layout is already mounted', () => {
    const view = render(<UtmCapture />);
    expect(document.cookie).not.toContain('utm_source=');
    state.query = 'utm_source=blog_coffee_recipe';
    window.history.replaceState(
      null,
      '',
      '/suite/create-image/z-image?utm_source=blog_coffee_recipe'
    );
    view.rerender(<UtmCapture />);
    expect(document.cookie).toContain('utm_source=blog_coffee_recipe');
  });
  it('preserves the first known source across later navigation', () => {
    state.query = 'utm_source=pinterest_image01';
    window.history.replaceState(null, '', '/?utm_source=pinterest_image01');
    const view = render(<UtmCapture />);
    state.query = 'utm_source=blog_coffee_recipe';
    window.history.replaceState(
      null,
      '',
      '/suite/create-image/z-image?utm_source=blog_coffee_recipe'
    );
    view.rerender(<UtmCapture />);
    expect(document.cookie).toContain('utm_source=pinterest_image01');
    expect(document.cookie).not.toContain('utm_source=blog_coffee_recipe');
  });
});
