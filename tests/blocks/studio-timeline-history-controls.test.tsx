// @vitest-environment happy-dom
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { StudioTimelineHistoryControls } from '@/shared/blocks/studio/studio-timeline-history-controls';

import { renderDirector } from '../helpers/director-intl';

afterEach(cleanup);
const toolbar = () => ({
  undoDisabled: false,
  redoDisabled: false,
  onUndo: vi.fn(),
  onRedo: vi.fn(),
});
it('connects buttons and platform shortcuts to the shared history', () => {
  const t = toolbar();
  renderDirector(<StudioTimelineHistoryControls toolbar={t} locked={false} />);
  fireEvent.click(screen.getByRole('button', { name: '撤销' }));
  fireEvent.keyDown(document.body, { key: 'z', metaKey: true });
  fireEvent.click(screen.getByRole('button', { name: '重做' }));
  fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true, shiftKey: true });
  expect(t.onUndo).toHaveBeenCalledTimes(2);
  expect(t.onRedo).toHaveBeenCalledTimes(2);
});
it('leaves text undo and modal keyboard input alone', () => {
  const t = toolbar();
  renderDirector(
    <>
      <StudioTimelineHistoryControls toolbar={t} locked={false} />
      <textarea aria-label="draft" />
      <div role="dialog">
        <button>dialog control</button>
      </div>
    </>
  );
  fireEvent.keyDown(screen.getByRole('textbox', { name: 'draft' }), {
    key: 'z',
    metaKey: true,
  });
  fireEvent.keyDown(screen.getByRole('button', { name: 'dialog control' }), {
    key: 'z',
    ctrlKey: true,
  });
  expect(t.onUndo).not.toHaveBeenCalled();
});
it('blocks buttons and shortcuts during production and removes listeners on unmount', () => {
  const t = toolbar();
  const result = renderDirector(
    <StudioTimelineHistoryControls toolbar={t} locked />
  );
  fireEvent.click(screen.getByRole('button', { name: '撤销' }));
  fireEvent.keyDown(document.body, { key: 'z', metaKey: true });
  expect(t.onUndo).not.toHaveBeenCalled();
  result.unmount();
  fireEvent.keyDown(document.body, { key: 'y', ctrlKey: true });
  expect(t.onRedo).not.toHaveBeenCalled();
});
