// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { CreateChooserDialog } = await import(
  '@/shared/blocks/character-suite/create-chooser-dialog'
);

let host: HTMLDivElement;
let root: Root;
let playSpy: ReturnType<typeof vi.spyOn>;

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  playSpy = vi
    .spyOn(HTMLMediaElement.prototype, 'play')
    .mockImplementation(() => Promise.resolve());
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);

  await act(async () => {
    root.render(
      <CreateChooserDialog
        open
        onOpenChange={() => undefined}
        onPick={() => undefined}
      />
    );
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

function hover(card: Element) {
  card.dispatchEvent(
    new MouseEvent('mouseover', {
      bubbles: true,
      relatedTarget: document.body,
    })
  );
}

function leave(card: Element) {
  card.dispatchEvent(
    new MouseEvent('mouseout', {
      bubbles: true,
      relatedTarget: document.body,
    })
  );
}

describe('CreateChooserDialog hover previews', () => {

  it('有获准供给时构建路径保持点击行为', () => {
    const onPick = vi.fn();
    act(() => {
      root.render(
        <CreateChooserDialog
          open
          onOpenChange={() => undefined}
          buildAvailable
          onPick={onPick}
        />
      );
    });
    const card = document.body.querySelector<HTMLButtonElement>(
      '[data-testid="character-create-path-build"]'
    )!;

    act(() => hover(card));
    act(() => card.click());

    expect(onPick).toHaveBeenCalledWith('build');
  });
});
