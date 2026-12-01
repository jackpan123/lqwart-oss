// @vitest-environment happy-dom
import { expect, it } from 'vitest';

import {
  DEFAULT_SHORTCUTS,
  parseShortcuts,
  shortcutAction,
  shortcutChord,
} from '@/shared/blocks/studio/studio-shortcuts';

it('rebinds commands, disables cleared shortcuts, normalizes platforms, and protects composition', () => {
  const bindings = parseShortcuts({
    ...DEFAULT_SHORTCUTS,
    select: 'Shift+s',
    duplicate: 'Mod+j',
    fit: '',
  });
  expect(
    shortcutAction(
      new KeyboardEvent('keydown', { key: 'S', shiftKey: true }),
      bindings
    )
  ).toBe('select');
  expect(
    shortcutAction(new KeyboardEvent('keydown', { key: 'v' }), bindings)
  ).toBeUndefined();
  expect(
    shortcutAction(
      new KeyboardEvent('keydown', { key: 'j', ctrlKey: true }),
      bindings
    )
  ).toBe('duplicate');
  expect(
    shortcutAction(
      new KeyboardEvent('keydown', { key: 'j', metaKey: true }),
      bindings
    )
  ).toBe('duplicate');
  expect(
    shortcutAction(new KeyboardEvent('keydown', { key: 'f' }), bindings)
  ).toBeUndefined();
  expect(
    shortcutAction(new KeyboardEvent('keydown', { key: 'Backspace' }), bindings)
  ).toBe('remove');
  expect(
    shortcutAction(
      new KeyboardEvent('keydown', {
        key: 'j',
        ctrlKey: true,
        isComposing: true,
      }),
      bindings
    )
  ).toBeUndefined();
  expect(shortcutChord(new KeyboardEvent('keydown', { key: ' ' }))).toBe(
    'Space'
  );
});
it('rejects malformed storage and removes duplicate assignments', () => {
  expect(parseShortcuts(null)).toEqual(DEFAULT_SHORTCUTS);
  const result = parseShortcuts({
    select: 'v',
    hand: 'v',
    duplicate: 'javascript:alert(1)',
  });
  expect(result.hand).toBe('');
  expect(result.duplicate).toBe('Mod+d');
});

it('supports separate composer actions and video tool bindings', async () => {
  const { inputShortcutAction } = await import(
    '@/shared/blocks/studio/studio-shortcuts'
  );
  const bindings = parseShortcuts({
    ...DEFAULT_SHORTCUTS,
    videoTrim: 'Shift+t',
  });
  expect(
    inputShortcutAction(
      new KeyboardEvent('keydown', { key: 'Enter' }),
      bindings
    )
  ).toBe('inputNewline');
  expect(
    inputShortcutAction(
      new KeyboardEvent('keydown', { key: 'Enter', metaKey: true }),
      bindings
    )
  ).toBe('inputSend');
  expect(
    inputShortcutAction(
      new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true }),
      bindings
    )
  ).toBe('inputNewline');
  expect(
    inputShortcutAction(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        metaKey: true,
        isComposing: true,
      }),
      bindings
    )
  ).toBeUndefined();
  expect(
    shortcutAction(
      new KeyboardEvent('keydown', { key: 'T', shiftKey: true }),
      bindings
    )
  ).toBe('videoTrim');
  expect(bindings.temporaryHand).toBe('Space');
  expect(bindings.hand).toBe('Space');
});
