// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const toastMock = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast: toastMock }));

import { AssetCardMenu } from '@/shared/blocks/image-suite/asset-card-menu';
import { saveAssetToBrandKit } from '@/shared/lib/brand-kit-client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

const EMPTY = { items: [], loading: false } as never;

describe('AssetCardMenu · Save to Brand Kit', () => {
  let host: HTMLElement;
  let root: Root;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.restoreAllMocks();
    toastMock.success.mockReset();
    toastMock.error.mockReset();
  });

  it('可点,点一下先收菜单再调回调一次', () => {
    const order: string[] = [];
    const onClose = vi.fn(() => order.push('close'));
    const onSaveToBrandKit = vi.fn(() => {
      order.push('save');
    });
    act(() => {
      root.render(
        <AssetCardMenu
          anchor={host}
          onClose={onClose}
          labels={EMPTY}
          folders={EMPTY}
          labelIds={[]}
          folderId={null}
          onDownload={vi.fn()}
          onToggleLabel={vi.fn()}
          onMoveToFolder={vi.fn()}
          onDelete={vi.fn()}
          onSaveToBrandKit={onSaveToBrandKit}
          onCreateCollection={vi.fn()}
        />
      );
    });
    const btn = document.querySelector(
      '[data-testid="asset-card-menu-brand-kit"]'
    ) as HTMLElement;
    expect(btn).toBeTruthy();
    expect(btn.getAttribute('aria-disabled')).not.toBe('true');
    expect(btn.getAttribute('title')).toBeNull();
    act(() => btn.click());
    expect(order).toEqual(['close', 'save']);
    expect(onSaveToBrandKit).toHaveBeenCalledTimes(1);
  });

  it('brandKitDisabled:aria-disabled + 原因 title,点击不调回调', () => {
    const onSaveToBrandKit = vi.fn();
    act(() => {
      root.render(
        <AssetCardMenu
          anchor={host}
          onClose={vi.fn()}
          labels={EMPTY}
          folders={EMPTY}
          labelIds={[]}
          folderId={null}
          onDownload={vi.fn()}
          onToggleLabel={vi.fn()}
          onMoveToFolder={vi.fn()}
          onDelete={vi.fn()}
          onSaveToBrandKit={onSaveToBrandKit}
          brandKitDisabled
          onCreateCollection={vi.fn()}
        />
      );
    });
    const btn = document.querySelector(
      '[data-testid="asset-card-menu-brand-kit"]'
    ) as HTMLElement;
    expect(btn.getAttribute('aria-disabled')).toBe('true');
    expect(btn.getAttribute('title')).toBe(
      'Only images can be saved to Brand Kit.'
    );
    act(() => btn.click());
    expect(onSaveToBrandKit).not.toHaveBeenCalled();
  });
});

describe('saveAssetToBrandKit', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    toastMock.success.mockReset();
    toastMock.error.mockReset();
  });

  it('请求体只有 assetId,成功出 Saved to Brand Kit', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal('fetch', fetchMock);
    await expect(saveAssetToBrandKit('a1')).resolves.toBe(true);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/brand-kit');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ assetId: 'a1' });
    expect(toastMock.success).toHaveBeenCalledWith('Saved to Brand Kit');
  });

  it('非 2xx 与网络错都出失败 toast', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false }));
    await expect(saveAssetToBrandKit('a1')).resolves.toBe(false);
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('x')));
    await expect(saveAssetToBrandKit('a1')).resolves.toBe(false);
    expect(toastMock.error).toHaveBeenCalledTimes(2);
    expect(toastMock.error).toHaveBeenCalledWith("Couldn't save to Brand Kit");
  });
});
