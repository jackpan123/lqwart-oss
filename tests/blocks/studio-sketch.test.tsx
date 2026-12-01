// @vitest-environment happy-dom
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { StudioSketchDialog } from '@/shared/blocks/studio/studio-sketch-dialog';

vi.mock('@/shared/blocks/director/director-studio-i18n', () => ({
  useDirectorStudioT: () => (key: string) => key,
}));
// Portalled dialog content can mount after its parent's initial effect.
vi.mock('@/shared/components/ui/dialog', async () => {
  const React = await import('react');
  return {
    Dialog: ({ children }: { children: React.ReactNode }) => {
      const [mounted, setMounted] = React.useState(false);
      React.useEffect(() => {
        queueMicrotask(() => setMounted(true));
      }, []);
      return mounted ? children : null;
    },
    DialogContent: ({ children }: { children: React.ReactNode }) => (
      <div>{children}</div>
    ),
    DialogTitle: ({ children }: { children: React.ReactNode }) => (
      <h2>{children}</h2>
    ),
  };
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
it('draws saved strokes when the dialog canvas mounts, without a user edit', async () => {
  const stroke = vi.fn();
  const context = {
    fillRect: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    stroke,
  };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    context as any
  );
  const onChange = vi.fn();
  const onPrepare = vi.fn();
  const props = {
    initial: {
      aspect: '1:1' as const,
      description: 'saved sketch',
      references: [],
      strokes: [
        {
          color: '#ef4444',
          width: 8,
          erase: false,
          points: [
            { x: 0.2, y: 0.3 },
            { x: 0.8, y: 0.7 },
          ],
        },
      ],
    },
    entities: [],
    onChange,
    onPrepare,
    onClose: vi.fn(),
  };
  const first = render(<StudioSketchDialog {...props} />);
  await waitFor(() => expect(stroke).toHaveBeenCalled());
  expect(context.moveTo).toHaveBeenCalledWith(204.8, 307.2);
  first.unmount();
  stroke.mockClear();
  render(<StudioSketchDialog {...props} />);
  await waitFor(() => expect(stroke).toHaveBeenCalled());
  expect(onChange).not.toHaveBeenCalled();
  expect(onPrepare).not.toHaveBeenCalled();
});
