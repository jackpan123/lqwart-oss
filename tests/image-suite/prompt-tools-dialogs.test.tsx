// @vitest-environment jsdom

/**
 * LQW-164 B6 根因守卫:`ImageToPromptDialog` 此前是手写
 * `<div role="dialog">`,全文件没有任何 Escape 处理,唯一的关闭入口是 X。
 * `tests/blocks/image-upscale-generative-controls.test.tsx` 把它整体 mock
 * 成裸 div,只断言过打开、从没断言过关闭,测不出这个缺陷(见
 * `docs/engineering-notes/mocked-component-hides-its-own-defect.md`)。这里
 * 挂真实组件,直接派发 Escape keydown 断言 `onClose` 被调用。
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ImageToPromptDialog } from '@/shared/blocks/image-suite/prompt-tools-dialogs';

vi.mock('next/image', () => ({
  default: ({
    alt = '',
    ...props
  }: React.ComponentProps<'img'> & { unoptimized?: boolean }) => (
    // eslint-disable-next-line @next/next/no-img-element -- isolated DOM contract test
    <img alt={alt} {...props} />
  ),
}));

afterEach(() => {
  document.body.innerHTML = '';
});

const baseProps = {
  image: null as string | null,
  text: null as string | null,
  loading: false,
  uploading: false,
  error: null as string | null,
  onUploadFiles: vi.fn(),
  onPickFromHistory: vi.fn(),
  onUsePrompt: vi.fn(),
};

describe('ImageToPromptDialog', () => {
  it('closes on Escape', async () => {
    const onClose = vi.fn();
    render(<ImageToPromptDialog open {...baseProps} onClose={onClose} />);

    const dialog = await screen.findByRole('dialog', {
      name: 'Image to Prompt',
    });

    fireEvent.keyDown(dialog, { key: 'Escape' });

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it('still closes via the X button', async () => {
    const onClose = vi.fn();
    render(<ImageToPromptDialog open {...baseProps} onClose={onClose} />);

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it('renders nothing when closed', () => {
    const onClose = vi.fn();
    render(
      <ImageToPromptDialog open={false} {...baseProps} onClose={onClose} />
    );

    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
