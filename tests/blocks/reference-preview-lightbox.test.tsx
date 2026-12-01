// @vitest-environment happy-dom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { ReferencePreviewLightbox } from '@/shared/blocks/image-suite/reference-preview-lightbox';

let host: HTMLDivElement;
let root: Root;
function Harness() {
  const [index, setIndex] = useState<number | null>(null);
  return (
    <>
      <button onClick={() => setIndex(0)}>Open reference</button>
      <ReferencePreviewLightbox
        refs={['https://media.test/bag.webp', 'https://media.test/scene.webp']}
        index={index}
        onIndexChange={setIndex}
        fullScreen
      />
    </>
  );
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root.render(<Harness />));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
it('opens in-page, navigates references, closes with Escape, and restores trigger focus', async () => {
  const trigger = host.querySelector('button')!;
  await act(async () => {
    trigger.focus();
    trigger.click();
  });
  const preview = () =>
    document.querySelector('[data-testid="reference-preview"]');
  expect(preview()?.querySelector('img')?.src).toBe(
    'https://media.test/bag.webp'
  );
  await act(async () => {
    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })
    );
  });
  expect(preview()?.querySelector('img')?.src).toBe(
    'https://media.test/scene.webp'
  );
  await act(async () => {
    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })
    );
  });
  expect(preview()?.querySelector('img')?.src).toBe(
    'https://media.test/scene.webp'
  );
  await act(async () => {
    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
    );
  });
  expect(preview()).toBeNull();
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(document.activeElement).toBe(trigger);
});
