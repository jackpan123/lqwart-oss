// @vitest-environment jsdom
import { useState } from 'react';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { ImageHistoryDialog } from '@/shared/blocks/image-suite/image-history-dialog';

const IMAGE = 'https://media.example.com/test/frame.png';
vi.mock('@/shared/hooks/use-asset-library', () => ({
  useAssetLibrary: () => ({
    items: [
      {
        id: 'frame',
        url: IMAGE,
        thumbUrl: IMAGE,
        kind: 'image',
        prompt: 'frame image',
      },
    ],
    skeleton: false,
    canLoadMore: false,
    error: null,
    unauthenticated: false,
  }),
}));
vi.mock('@/shared/hooks/use-upload-history', () => ({
  useUploadHistory: () => ({
    items: [],
    loading: false,
    hasMore: false,
    error: null,
    unauthenticated: false,
  }),
}));

let query: {
  matches: boolean;
  addEventListener: ReturnType<typeof vi.fn>;
  removeEventListener: ReturnType<typeof vi.fn>;
};
let resize: () => void;
beforeEach(() => {
  query = {
    matches: true,
    addEventListener: vi.fn((_event, listener) => {
      resize = listener;
    }),
    removeEventListener: vi.fn(),
  };
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => query)
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Picker({ onClose }: { onClose: () => void }) {
  const [selected, setSelected] = useState<string[]>([]);
  const [open, setOpen] = useState(true);
  return (
    <ImageHistoryDialog
      open={open}
      variant="frames"
      showChecks={false}
      selectedUrls={selected}
      onPick={(url) => setSelected([url])}
      onClose={() => {
        setOpen(false);
        onClose();
      }}
    />
  );
}

it('keeps a mobile selection open until Confirm and disables confirmation while empty', () => {
  const close = vi.fn();
  render(<Picker onClose={close} />);
  expect(
    screen.getByRole('button', { name: 'Confirm' }).hasAttribute('disabled')
  ).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Use frame image' }));
  expect(close).not.toHaveBeenCalled();
  expect(
    screen.getByRole('dialog', { name: 'Select Start/End frame image (1/2)' })
  ).toBeTruthy();
  expect(
    screen.getByRole('button', { name: 'Confirm' }).hasAttribute('disabled')
  ).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
  expect(close).toHaveBeenCalledOnce();
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('preserves selected frames while moving between the modal and desktop popover', () => {
  const close = vi.fn();
  render(<Picker onClose={close} />);
  fireEvent.click(screen.getByRole('button', { name: 'Use frame image' }));
  act(() => {
    query.matches = false;
    resize();
  });
  expect(screen.queryByRole('button', { name: 'Confirm' })).toBeNull();
  expect(screen.getByText('Select Start/End frame image (1/2)')).toBeTruthy();
  act(() => {
    query.matches = true;
    resize();
  });
  expect(
    screen.getByRole('dialog', { name: 'Select Start/End frame image (1/2)' })
  ).toBeTruthy();
  expect(
    screen.getByRole('button', { name: 'Confirm' }).hasAttribute('disabled')
  ).toBe(false);
  expect(close).not.toHaveBeenCalled();
});

it('closes the mobile modal once on Escape', () => {
  const close = vi.fn();
  render(<Picker onClose={close} />);
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(close).toHaveBeenCalledOnce();
  expect(screen.queryByRole('dialog')).toBeNull();
});
