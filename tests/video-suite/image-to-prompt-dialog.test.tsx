// @vitest-environment jsdom
/**
 * Image to Prompt 弹框:三态 —— 空态 / 反推中 /
 * 有结果,以及 Use Prompt 把结果整段交回宿主。
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ImageToPromptDialog } from '@/shared/blocks/video-suite/image-to-prompt-dialog';

const IMAGE = 'https://media.test/uploads/night-street.png';

afterEach(cleanup);

function renderDialog(
  over: Partial<Parameters<typeof ImageToPromptDialog>[0]> = {}
) {
  const props = {
    image: null,
    prompt: null,
    generating: false,
    error: null,
    onClose: vi.fn(),
    onUploadFiles: vi.fn(),
    onPickHistory: vi.fn(),
    onRemove: vi.fn(),
    onPreview: vi.fn(),
    onUse: vi.fn(),
    ...over,
  };
  render(<ImageToPromptDialog {...props} />);
  return props;
}

describe('ImageToPromptDialog', () => {
  it('空态:投放区文案 + History 是独立动作位 + Use Prompt 禁用', () => {
    const props = renderDialog();
    const dialog = screen.getByRole('dialog', { name: 'Image to Prompt' });
    expect(within(dialog).getByText('Upload or choose an image')).toBeTruthy();
    expect(within(dialog).getByText(/Click or drag to upload/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'History' }));
    expect(props.onPickHistory).toHaveBeenCalledTimes(1);
    expect(
      within(dialog)
        .getByRole('button', { name: 'Use Prompt (upload an image first)' })
        .hasAttribute('disabled')
    ).toBe(true);
    expect(within(dialog).queryByRole('button', { name: 'Remove' })).toBeNull();
  });

  it('反推中:右栏「Generating prompt...」,Use Prompt 仍禁用', () => {
    renderDialog({ image: IMAGE, generating: true });
    const dialog = screen.getByRole('dialog', { name: 'Image to Prompt' });
    expect(within(dialog).getByText('Generating prompt...')).toBeTruthy();
    expect(
      within(dialog)
        .getByRole('button', { name: /Use Prompt/ })
        .hasAttribute('disabled')
    ).toBe(true);
  });

  it('有结果:图带 Expand preview / Replace / Remove,Use Prompt 把整段交回宿主', () => {
    const props = renderDialog({
      image: IMAGE,
      prompt: 'Cinematic portrait, rainy night.',
    });
    const dialog = screen.getByRole('dialog', { name: 'Image to Prompt' });
    expect(
      dialog.querySelectorAll(`img[src="${IMAGE}"]`).length
    ).toBeGreaterThan(0);
    expect(
      within(dialog).getByTestId('image-to-prompt-result').textContent
    ).toBe('Cinematic portrait, rainy night.');
    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Expand preview' })
    );
    expect(props.onPreview).toHaveBeenCalledTimes(1);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));
    expect(props.onRemove).toHaveBeenCalledTimes(1);
    const use = within(dialog).getByRole('button', { name: 'Use Prompt' });
    expect(use.hasAttribute('disabled')).toBe(false);
    fireEvent.click(use);
    expect(props.onUse).toHaveBeenCalledWith(
      'Cinematic portrait, rainy night.'
    );
  });

  it('反推失败:右栏露错误句,Use Prompt 禁用', () => {
    renderDialog({
      image: IMAGE,
      error: 'Could not generate a prompt. Try another image.',
    });
    const dialog = screen.getByRole('dialog', { name: 'Image to Prompt' });
    expect(
      within(dialog).getByText(
        'Could not generate a prompt. Try another image.'
      )
    ).toBeTruthy();
    expect(
      within(dialog)
        .getByRole('button', { name: /Use Prompt/ })
        .hasAttribute('disabled')
    ).toBe(true);
  });
});
