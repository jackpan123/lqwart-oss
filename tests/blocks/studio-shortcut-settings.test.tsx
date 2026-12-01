// @vitest-environment happy-dom
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import {
  DEFAULT_PIPELINE_PREFERENCES,
  PipelineSettings,
} from '@/shared/blocks/studio/studio-canvas-tools';

vi.mock('@/shared/blocks/director/director-studio-i18n', () => ({
  useDirectorStudioT: () => (key: string) => key,
}));
afterEach(cleanup);
it('Escape cancels a binding recording without dismissing the settings draft', async () => {
  const onPreferences = vi.fn();
  const ui = render(
    <PipelineSettings
      preferences={DEFAULT_PIPELINE_PREFERENCES}
      onPreferences={onPreferences}
      onDraw={vi.fn()}
      disabled={false}
    />
  );
  fireEvent.click(ui.getByRole('button', { name: 'freeCanvas.settings' }));
  await waitFor(() => expect(ui.getByRole('dialog')).toBeTruthy());
  fireEvent.click(ui.getByRole('button', { name: '工具' }));
  const select = ui.getByRole('button', { name: '选择工具 快捷键' });
  fireEvent.click(select);
  expect(select.textContent).toContain('请按快捷键');
  fireEvent.keyDown(select, { key: 'Escape' });
  expect(ui.getByRole('dialog')).toBeTruthy();
  expect(select.textContent).not.toContain('请按快捷键');
  fireEvent.click(select);
  fireEvent.keyDown(select, { key: 'r' });
  fireEvent.click(ui.getByRole('button', { name: 'freeCanvas.save' }));
  expect(onPreferences).toHaveBeenCalledWith(
    expect.objectContaining({
      shortcuts: expect.objectContaining({ select: 'r' }),
    })
  );
});
