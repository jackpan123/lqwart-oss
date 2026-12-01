// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { StudioPromptEditor } from '@/shared/blocks/studio/studio-prompt-editor';

afterEach(cleanup);
const references = [{ url: 'https://media.test/lin.png', name: '林晚' }];
it('keeps pasted script paragraphs, quotations and unknown references verbatim', async () => {
  const change = vi.fn();
  render(
    <StudioPromptEditor
      value=""
      onChange={change}
      references={references}
      label="Prompt"
      expanded={false}
    />
  );
  const editor = await screen.findByRole('textbox', { name: 'Prompt' });
  const text =
    '角色参考：@图1=林晚\n\n林晚：“八点三十八分。”\n未知 @图99，保持原句。';
  fireEvent.paste(editor, { clipboardData: { getData: () => text } });
  await waitFor(() => expect(change).toHaveBeenLastCalledWith(text));
  expect(editor.querySelectorAll('[data-scene-reference]')).toHaveLength(1);
  expect(editor.textContent).toContain('@图99');
});
it('updates thumbnail references without changing source prompt or firing a rewrite', async () => {
  const change = vi.fn();
  const text = '林晚 @图1\n老陈：“保持原台词。”';
  const props = {
    value: text,
    onChange: change,
    references,
    label: 'Prompt',
    expanded: false,
  };
  const view = render(<StudioPromptEditor {...props} />);
  const editor = await screen.findByRole('textbox', { name: 'Prompt' });
  view.rerender(
    <StudioPromptEditor
      {...props}
      references={[{ ...references[0], url: 'https://media.test/new.png' }]}
    />
  );
  await waitFor(() =>
    expect(editor.querySelector('img')?.getAttribute('src')).toBe(
      'https://media.test/new.png'
    )
  );
  expect(editor.textContent).toBe('林晚 @图1老陈：“保持原台词。”');
  expect(change).not.toHaveBeenCalled();
});
