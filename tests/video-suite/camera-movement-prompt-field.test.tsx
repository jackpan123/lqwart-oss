// @vitest-environment jsdom

import { useState, type AnchorHTMLAttributes } from 'react';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { VIDEO_CAMERA_MOVES } from '@/shared/blocks/video-suite/camera-movement';
import { PromptField } from '@/shared/blocks/video-suite/fields';

vi.mock('@/core/i18n/navigation', () => ({
  Link: ({
    href,
    children,
    ...props
  }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

afterEach(cleanup);

function ControlledHarness() {
  const [value, setValue] = useState('A child runs.');
  const [moveId, setMoveId] = useState<string | null>('tracking_shot');

  return (
    <>
      <PromptField
        title="Prompt"
        placeholder="Describe a video"
        value={value}
        onChange={setValue}
        cameraPreset={{
          moveId,
          moves: VIDEO_CAMERA_MOVES,
          onChange: setMoveId,
        }}
      />
      <output data-testid="plain-text">{value}</output>
      <button type="button" onClick={() => setMoveId('pan_left')}>
        Set Pan Left
      </button>
      <button type="button" onClick={() => setMoveId(null)}>
        Clear Camera
      </button>
    </>
  );
}

describe('video-suite PromptField camera movement', () => {
  it('renders the controlled camera atom without changing the plain prompt and labels the Camera action', async () => {
    const onCamera = vi.fn();

    render(
      <>
        <PromptField
          title="Prompt"
          placeholder="Describe a video"
          value="A child runs."
          onChange={() => {}}
          promptTools
          onCamera={onCamera}
          cameraPreset={{
            moveId: 'tracking_shot',
            moves: VIDEO_CAMERA_MOVES,
            onChange: () => {},
          }}
        />
        <output data-testid="plain-text">A child runs.</output>
      </>
    );

    expect(
      await screen.findByRole('button', {
        name: 'Switch Camera movement: Tracking Shot',
      })
    ).toBeTruthy();
    expect(screen.getByTestId('plain-text').textContent).toBe('A child runs.');

    const cameraButton = screen.getByRole('button', {
      name: 'Add camera movement',
    });
    expect(cameraButton.textContent).toContain('Camera');
    fireEvent.click(cameraButton);
    expect(onCamera).toHaveBeenCalledTimes(1);
  });

  it('clears the prompt before clearing the controlled camera exactly once', () => {
    const onClear = vi.fn();
    const onCameraChange = vi.fn();

    render(
      <PromptField
        title="Prompt"
        placeholder="Describe a video"
        value="A child runs."
        onChange={() => {}}
        onClear={onClear}
        cameraPreset={{
          moveId: 'tracking_shot',
          moves: VIDEO_CAMERA_MOVES,
          onChange: onCameraChange,
        }}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Clear Prompt' }));

    expect(onClear).toHaveBeenCalledTimes(1);
    expect(onCameraChange).toHaveBeenCalledTimes(1);
    expect(onCameraChange).toHaveBeenCalledWith(null);
    const [clearCallOrder] = onClear.mock.invocationCallOrder;
    const [cameraCallOrder] = onCameraChange.mock.invocationCallOrder;
    expect(clearCallOrder).toBeDefined();
    expect(cameraCallOrder).toBeDefined();
    expect(clearCallOrder!).toBeLessThan(cameraCallOrder!);
  });

  it('keeps camera-only Clear enabled without enabling Enhance', () => {
    const onClear = vi.fn();
    const onCameraChange = vi.fn();

    render(
      <PromptField
        title="Prompt"
        placeholder="Describe a video"
        value=""
        onChange={() => {}}
        promptTools
        onEnhance={() => {}}
        onClear={onClear}
        cameraPreset={{
          moveId: 'tracking_shot',
          moves: VIDEO_CAMERA_MOVES,
          onChange: onCameraChange,
        }}
      />
    );

    const clearButton = screen.getByRole('button', { name: 'Clear Prompt' });
    const enhanceButton = screen.getByRole('button', {
      name: 'Enhance Prompt',
    });
    expect(clearButton.getAttribute('disabled')).toBeNull();
    expect(enhanceButton.getAttribute('disabled')).not.toBeNull();

    fireEvent.click(clearButton);

    expect(onClear).toHaveBeenCalledTimes(1);
    expect(onCameraChange).toHaveBeenCalledTimes(1);
    expect(onCameraChange).toHaveBeenCalledWith(null);
    const [clearCallOrder] = onClear.mock.invocationCallOrder;
    const [cameraCallOrder] = onCameraChange.mock.invocationCallOrder;
    expect(clearCallOrder).toBeDefined();
    expect(cameraCallOrder).toBeDefined();
    expect(clearCallOrder!).toBeLessThan(cameraCallOrder!);
  });

  it('preserves legacy prompt, Clear, and Camera behavior without cameraPreset', () => {
    const onClear = vi.fn();

    render(
      <PromptField
        title="Prompt"
        placeholder="Describe a video"
        value="A child runs."
        onChange={() => {}}
        promptTools
        onCamera={() => {}}
        onClear={onClear}
      />
    );

    expect(
      screen.getByRole('textbox', { name: 'Prompt' }).textContent
    ).toContain('A child runs.');
    expect(
      screen.getByRole('button', { name: 'Add camera movement' })
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear Prompt' }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it('synchronizes external camera replacements and removal with at most one atom', async () => {
    render(<ControlledHarness />);

    expect(
      await screen.findByRole('button', {
        name: 'Switch Camera movement: Tracking Shot',
      })
    ).toBeTruthy();
    expect(screen.getByTestId('plain-text').textContent).toBe('A child runs.');

    fireEvent.click(screen.getByRole('button', { name: 'Set Pan Left' }));
    expect(
      await screen.findByRole('button', {
        name: 'Switch Camera movement: Pan Left',
      })
    ).toBeTruthy();
    expect(
      screen.getAllByRole('button', { name: /^Switch Camera movement:/ })
    ).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: 'Clear Camera' }));
    await waitFor(() => {
      expect(
        screen.queryAllByRole('button', {
          name: /^Switch Camera movement:/,
        })
      ).toHaveLength(0);
    });
    expect(screen.getByTestId('plain-text').textContent).toBe('A child runs.');
  });
});
