// @vitest-environment jsdom

/**
 * LQW-253:PickerUploadField 有图态走边缘变换。
 * 底图 128 宽;前景 1280 宽且 eager + fetchpriority=high;视频 / blob 不变换。
 */
import type { ReactNode } from 'react';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/core/i18n/navigation', () => ({
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
  useRouter: () => ({ push: vi.fn() }),
}));

const IMG = 'https://media.example.com/uploads/abc.jpg';

async function renderField(value: string) {
  vi.resetModules();
  process.env.NEXT_PUBLIC_MEDIA_TRANSFORM = '1';
  const { PickerUploadField } = await import(
    '@/shared/blocks/video-suite/fields'
  );
  return render(
    <PickerUploadField
      title="Reference"
      entries={[]}
      emptyTitle="e"
      emptyHint="h"
      value={value}
      onEntry={() => {}}
      onClear={() => {}}
    />
  );
}

afterEach(() => {
  cleanup();
  delete process.env.NEXT_PUBLIC_MEDIA_TRANSFORM;
});

describe('PickerUploadField 有图态变换', () => {
  it('底图 128 宽,前景 1280 宽 + eager + fetchpriority=high', async () => {
    const { container } = await renderField(IMG);
    const imgs = container.querySelectorAll('img');
    expect(imgs).toHaveLength(2);
    const [bg, fg] = Array.from(imgs);
    expect(bg.getAttribute('src')).toContain(
      '/cdn-cgi/image/width=128,format=auto,onerror=redirect/uploads/abc.jpg'
    );
    expect(fg.getAttribute('src')).toContain(
      '/cdn-cgi/image/width=1280,format=auto,onerror=redirect/uploads/abc.jpg'
    );
    expect(fg.getAttribute('loading')).toBe('eager');
    expect(fg.getAttribute('fetchpriority')).toBe('high');
  });

  it('视频走 <video>,不变换;blob 地址回落原值', async () => {
    const v = await renderField('https://media.example.com/uploads/a.mp4');
    expect(v.container.querySelector('video')).not.toBeNull();
    expect(v.container.querySelector('img')).toBeNull();
    cleanup();
    const b = await renderField('blob:http://localhost/xyz');
    for (const img of Array.from(b.container.querySelectorAll('img'))) {
      expect(decodeURIComponent(img.getAttribute('src') ?? '')).toContain(
        'blob:'
      );
      expect(img.getAttribute('src')).not.toContain('cdn-cgi');
    }
  });
});
