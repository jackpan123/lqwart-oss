// @vitest-environment jsdom

import { useState } from 'react';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { Editor } from '@tiptap/core';
import { Document } from '@tiptap/extension-document';
import { Paragraph } from '@tiptap/extension-paragraph';
import { Text } from '@tiptap/extension-text';
import { EditorContent } from '@tiptap/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { cameraPresetExtension } from '@/shared/blocks/image-suite/prompt-camera-preset';
import { PromptEditor } from '@/shared/blocks/image-suite/prompt-editor';
import { VIDEO_CAMERA_MOVES } from '@/shared/blocks/video-suite/camera-movement';

const originalScrollIntoViewDescriptor = Object.getOwnPropertyDescriptor(
  Element.prototype,
  'scrollIntoView'
);

const setViewport = (width: number, height: number) => {
  Object.defineProperty(window, 'innerWidth', {
    configurable: true,
    value: width,
  });
  Object.defineProperty(window, 'innerHeight', {
    configurable: true,
    value: height,
  });
};

let resizeObserverCallback: ResizeObserverCallback | null = null;
let resizeObserverDisconnect: ReturnType<typeof vi.fn> | null = null;
let resizeObserverObserve: ReturnType<typeof vi.fn> | null = null;

class MockResizeObserver implements ResizeObserver {
  constructor(callback: ResizeObserverCallback) {
    resizeObserverCallback = callback;
    resizeObserverDisconnect = this.disconnect;
    resizeObserverObserve = this.observe;
  }

  observe = vi.fn();
  unobserve = vi.fn();
  disconnect = vi.fn();
}

afterEach(() => {
  cleanup();
  if (originalScrollIntoViewDescriptor) {
    Object.defineProperty(
      Element.prototype,
      'scrollIntoView',
      originalScrollIntoViewDescriptor
    );
  } else {
    Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
  }
  setViewport(1024, 768);
  resizeObserverCallback = null;
  resizeObserverDisconnect = null;
  resizeObserverObserve = null;
  vi.unstubAllGlobals();
});

function Harness({
  onCameraChange,
}: {
  onCameraChange?: (moveId: string | null) => void;
} = {}) {
  const [text, setText] = useState('A child runs.');
  const [moveId, setMoveId] = useState<string | null>('tracking_shot');
  const changeCamera = (nextId: string | null) => {
    onCameraChange?.(nextId);
    setMoveId(nextId);
  };

  return (
    <>
      <PromptEditor
        value={text}
        onChange={setText}
        placeholder=""
        ariaLabel="Prompt"
        cameraPreset={{
          moveId,
          moves: VIDEO_CAMERA_MOVES,
          onChange: changeCamera,
        }}
      />
      <output data-testid="move-id">{moveId ?? 'none'}</output>
      <output data-testid="plain-text">{text}</output>
      <button type="button" onClick={() => setMoveId('zoom_in')}>
        Set Zoom In
      </button>
      <button type="button" onClick={() => setMoveId(null)}>
        Clear Camera
      </button>
      <button type="button" onClick={() => setMoveId('tracking_shot')}>
        Set Tracking Shot
      </button>
      <button type="button" onClick={() => setText('A child jumps.')}>
        Replace Text
      </button>
    </>
  );
}

function OptionalHarness() {
  const [enabled, setEnabled] = useState(false);
  const [moveId, setMoveId] = useState<string | null>('tracking_shot');

  return (
    <>
      <PromptEditor
        value="A child runs."
        onChange={() => {}}
        placeholder=""
        ariaLabel="Optional Prompt"
        cameraPreset={
          enabled
            ? {
                moveId,
                moves: VIDEO_CAMERA_MOVES,
                onChange: setMoveId,
              }
            : undefined
        }
      />
      <button type="button" onClick={() => setEnabled((value) => !value)}>
        Toggle Camera
      </button>
    </>
  );
}

function renderCameraEditor(
  onCameraChange: (moveId: string | null) => void = () => {}
) {
  const editor = new Editor({
    extensions: [
      Document,
      Paragraph,
      Text,
      cameraPresetExtension(() => ({
        moveId: 'tracking_shot',
        moves: VIDEO_CAMERA_MOVES,
        onChange: onCameraChange,
      })),
    ],
    content: {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'A child runs.' },
            { type: 'cameraPreset', attrs: { moveId: 'tracking_shot' } },
          ],
        },
      ],
    },
  });
  const { unmount } = render(<EditorContent editor={editor} />);

  return { editor, unmount };
}

function cameraAtomPosition(editor: Editor) {
  let atomPosition = -1;
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === 'cameraPreset') atomPosition = pos;
  });
  return atomPosition;
}

describe('PromptEditor cameraPreset', () => {
  it('opens and replaces the selected camera atom entirely from the keyboard', async () => {
    const onCameraChange = vi.fn();
    const { editor, unmount } = renderCameraEditor(onCameraChange);

    try {
      const chip = await screen.findByRole('button', {
        name: 'Switch Camera movement: Tracking Shot',
      });
      expect(chip.tabIndex).toBe(-1);
      editor.commands.setNodeSelection(cameraAtomPosition(editor));

      fireEvent.keyDown(editor.view.dom, { key: 'Enter' });

      await screen.findByRole('listbox', {
        name: 'Switch camera movement',
      });
      const selectedOption = screen.getByRole('option', {
        name: 'Tracking Shot',
      });
      expect(document.activeElement).toBe(selectedOption);

      const selectedIndex = VIDEO_CAMERA_MOVES.findIndex(
        (move) => move.id === 'tracking_shot'
      );
      const nextMove =
        VIDEO_CAMERA_MOVES[(selectedIndex + 1) % VIDEO_CAMERA_MOVES.length];
      const nextOption = screen.getByRole('option', { name: nextMove.label });
      fireEvent.keyDown(selectedOption, { key: 'ArrowDown' });
      expect(document.activeElement).toBe(nextOption);

      fireEvent.keyDown(nextOption, { key: 'Enter' });

      expect(onCameraChange).toHaveBeenCalledTimes(1);
      expect(onCameraChange).toHaveBeenCalledWith(nextMove.id);
      expect(screen.queryByRole('listbox')).toBeNull();
      const moveIds: string[] = [];
      editor.state.doc.descendants((node) => {
        if (node.type.name === 'cameraPreset') {
          moveIds.push(node.attrs.moveId as string);
        }
      });
      expect(moveIds).toEqual([nextMove.id]);
    } finally {
      unmount();
      editor.destroy();
    }
  });

  it('opens the selected camera atom with Space from the editor', async () => {
    const { editor, unmount } = renderCameraEditor();

    try {
      await screen.findByRole('button', {
        name: 'Switch Camera movement: Tracking Shot',
      });
      editor.commands.setNodeSelection(cameraAtomPosition(editor));

      fireEvent.keyDown(editor.view.dom, {
        key: ' ',
        code: 'Space',
        keyCode: 32,
      });

      expect(
        await screen.findByRole('listbox', {
          name: 'Switch camera movement',
        })
      ).toBeTruthy();
    } finally {
      unmount();
      editor.destroy();
    }
  });

  it('leaves Enter and Space available to a regular text caret', async () => {
    const { editor, unmount } = renderCameraEditor();

    try {
      await screen.findByRole('button', {
        name: 'Switch Camera movement: Tracking Shot',
      });
      editor.commands.setTextSelection(2);

      fireEvent.keyDown(editor.view.dom, { key: 'Enter' });

      expect(editor.state.doc.childCount).toBe(2);
      expect(screen.queryByRole('listbox')).toBeNull();

      editor.commands.setTextSelection(2);
      const spaceEvent = new KeyboardEvent('keydown', {
        key: ' ',
        code: 'Space',
        bubbles: true,
        cancelable: true,
      });
      expect(editor.view.dom.dispatchEvent(spaceEvent)).toBe(true);
      expect(spaceEvent.defaultPrevented).toBe(false);
      expect(screen.queryByRole('listbox')).toBeNull();
    } finally {
      unmount();
      editor.destroy();
    }
  });

  it('adds and removes the optional schema only when cameraPreset availability changes', async () => {
    render(<OptionalHarness />);
    const legacyEditor = screen.getByRole('textbox', {
      name: 'Optional Prompt',
    });
    expect(document.querySelector('[data-camera-preset-node]')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Toggle Camera' }));
    await screen.findByRole('button', {
      name: 'Switch Camera movement: Tracking Shot',
    });
    const cameraEditor = screen.getByRole('textbox', {
      name: 'Optional Prompt',
    });
    expect(cameraEditor).not.toBe(legacyEditor);

    fireEvent.click(screen.getByRole('button', { name: 'Toggle Camera' }));
    await waitFor(() => {
      expect(document.querySelector('[data-camera-preset-node]')).toBeNull();
    });
    expect(screen.getByRole('textbox', { name: 'Optional Prompt' })).not.toBe(
      cameraEditor
    );
    expect(
      screen.getByRole('textbox', { name: 'Optional Prompt' }).textContent
    ).toBe('A child runs.');
  });

  it('renders one inline atom and replaces it from the quick listbox', async () => {
    render(<Harness />);

    const chip = await screen.findByRole('button', {
      name: 'Switch Camera movement: Tracking Shot',
    });
    expect(chip.textContent).toContain('@Tracking Shot');
    expect(document.querySelectorAll('[data-camera-preset-node]')).toHaveLength(
      1
    );

    fireEvent.click(chip);
    const listbox = screen.getByRole('listbox', {
      name: 'Switch camera movement',
    });
    expect(listbox.parentElement).toBe(document.body);
    expect(listbox.querySelectorAll('[role="option"]')).toHaveLength(13);
    expect(
      screen
        .getByRole('option', { name: 'Tracking Shot' })
        .getAttribute('aria-selected')
    ).toBe('true');

    fireEvent.click(screen.getByRole('option', { name: 'Pan Left' }));
    expect(screen.getByTestId('move-id').textContent).toBe('pan_left');
    expect(screen.getByTestId('plain-text').textContent).toBe('A child runs.');
    expect(
      await screen.findByRole('button', {
        name: 'Switch Camera movement: Pan Left',
      })
    ).toBeTruthy();
    expect(document.querySelectorAll('[data-camera-preset-node]')).toHaveLength(
      1
    );
  });

  it('activates the focused listbox option once with Space', async () => {
    const onCameraChange = vi.fn();
    render(<Harness onCameraChange={onCameraChange} />);

    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Switch Camera movement: Tracking Shot',
      })
    );
    const option = screen.getByRole('option', { name: 'Pan Left' });
    option.focus();

    fireEvent.keyDown(option, { key: ' ', code: 'Space' });

    expect(onCameraChange).toHaveBeenCalledTimes(1);
    expect(onCameraChange).toHaveBeenCalledWith('pan_left');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('keeps inside presses open and closes on Escape or an outside press', async () => {
    render(<Harness />);

    const chip = await screen.findByRole('button', {
      name: 'Switch Camera movement: Tracking Shot',
    });
    fireEvent.click(chip);
    fireEvent.mouseDown(screen.getByRole('option', { name: 'Pan Left' }));
    expect(screen.getByRole('listbox')).toBeTruthy();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(document.activeElement).toBe(chip);

    fireEvent.click(chip);
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('positions the portal, focuses the selected option, and loops arrow navigation', async () => {
    const scrollIntoView = vi.fn();
    Object.defineProperty(Element.prototype, 'scrollIntoView', {
      configurable: true,
      value: scrollIntoView,
    });
    render(<Harness />);

    const chip = await screen.findByRole('button', {
      name: 'Switch Camera movement: Tracking Shot',
    });
    vi.spyOn(chip, 'getBoundingClientRect').mockReturnValue({
      bottom: 92,
      height: 16,
      left: 37,
      right: 153,
      top: 76,
      width: 116,
      x: 37,
      y: 76,
      toJSON: () => ({}),
    });

    fireEvent.click(chip);
    const listbox = screen.getByRole('listbox');
    const selected = screen.getByRole('option', { name: 'Tracking Shot' });
    expect(listbox.style.left).toBe('37px');
    expect(listbox.style.top).toBe('98px');
    expect(document.activeElement).toBe(selected);
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });

    const first = screen.getByRole('option', { name: 'Pan Left' });
    const last = screen.getByRole('option', { name: 'FPV Drone' });
    first.focus();
    fireEvent.keyDown(listbox, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(last);
    fireEvent.keyDown(listbox, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(first);
  });

  it('links the trigger to its listbox and keeps a 200px list above the lower-right viewport edge', async () => {
    setViewport(390, 300);
    render(<Harness />);
    const chip = await screen.findByRole('button', {
      name: 'Switch Camera movement: Tracking Shot',
    });
    vi.spyOn(chip, 'getBoundingClientRect').mockReturnValue({
      bottom: 280,
      height: 20,
      left: 350,
      right: 390,
      top: 260,
      width: 40,
      x: 350,
      y: 260,
      toJSON: () => ({}),
    });

    fireEvent.click(chip);
    const listbox = screen.getByRole('listbox', {
      name: 'Switch camera movement',
    });
    expect(chip.getAttribute('aria-controls')).toBe(listbox.id);
    expect(listbox.id).not.toBe('');
    expect(listbox.style.left).toBe('182px');
    expect(listbox.style.top).toBe('8px');
    expect(listbox.style.width).toBe('200px');
    expect(listbox.style.maxHeight).toBe('246px');

    fireEvent.keyDown(document, { key: 'Escape' });
    vi.stubGlobal(
      'visualViewport',
      Object.assign(new EventTarget(), {
        height: 240,
        offsetLeft: 40,
        offsetTop: 30,
        width: 320,
      }) as VisualViewport
    );
    vi.mocked(chip.getBoundingClientRect).mockReturnValue({
      bottom: 260,
      height: 20,
      left: 340,
      right: 370,
      top: 240,
      width: 30,
      x: 340,
      y: 240,
      toJSON: () => ({}),
    });

    fireEvent.click(chip);
    const offsetListbox = screen.getByRole('listbox');
    expect(offsetListbox.style.left).toBe('152px');
    expect(offsetListbox.style.top).toBe('38px');
    expect(offsetListbox.style.width).toBe('200px');
    expect(offsetListbox.style.maxHeight).toBe('196px');
  });

  it('shrinks in an extremely small viewport and follows resize, captured scroll, and its editor layout observer', async () => {
    vi.stubGlobal('ResizeObserver', MockResizeObserver);
    setViewport(150, 180);
    render(<Harness />);
    const chip = await screen.findByRole('button', {
      name: 'Switch Camera movement: Tracking Shot',
    });
    let rect = {
      bottom: 170,
      height: 20,
      left: 140,
      right: 150,
      top: 150,
      width: 10,
      x: 140,
      y: 150,
      toJSON: () => ({}),
    } as DOMRect;
    vi.spyOn(chip, 'getBoundingClientRect').mockImplementation(() => rect);
    const removeWindowListener = vi.spyOn(window, 'removeEventListener');

    fireEvent.click(chip);
    const listbox = screen.getByRole('listbox');
    const layoutRoot = screen.getByRole('textbox', { name: 'Prompt' });
    expect(resizeObserverObserve).toHaveBeenCalledWith(chip);
    expect(resizeObserverObserve).toHaveBeenCalledWith(layoutRoot);
    expect(resizeObserverObserve).toHaveBeenCalledTimes(2);
    expect(listbox.style.left).toBe('8px');
    expect(listbox.style.width).toBe('134px');
    expect(Number.parseFloat(listbox.style.top)).toBeGreaterThanOrEqual(8);
    expect(Number.parseFloat(listbox.style.maxHeight)).toBeLessThanOrEqual(164);

    setViewport(390, 400);
    rect = { ...rect, left: 20, right: 120, top: 20, bottom: 40, x: 20, y: 20 };
    fireEvent(window, new Event('resize'));
    expect(listbox.style.left).toBe('20px');
    expect(listbox.style.top).toBe('46px');
    expect(listbox.style.width).toBe('200px');

    rect = {
      ...rect,
      left: 180,
      right: 280,
      top: 330,
      bottom: 350,
      x: 180,
      y: 330,
    };
    act(() => resizeObserverCallback?.([], {} as ResizeObserver));
    expect(listbox.style.left).toBe('180px');
    expect(listbox.style.top).toBe('74px');

    rect = {
      ...rect,
      left: 100,
      right: 200,
      top: 100,
      bottom: 120,
      x: 100,
      y: 100,
    };
    fireEvent.scroll(window);
    expect(listbox.style.left).toBe('100px');
    expect(listbox.style.top).toBe('126px');

    cleanup();
    expect(resizeObserverDisconnect).toHaveBeenCalledTimes(1);
    expect(removeWindowListener).toHaveBeenCalledWith(
      'scroll',
      expect.any(Function),
      true
    );
    removeWindowListener.mockRestore();
  });

  it.each(['Backspace', 'Delete'])('removes the chip with %s', async (key) => {
    render(<Harness />);

    fireEvent.keyDown(
      await screen.findByRole('button', {
        name: 'Switch Camera movement: Tracking Shot',
      }),
      { key }
    );

    expect(screen.getByTestId('move-id').textContent).toBe('none');
    expect(document.querySelector('[data-camera-preset-node]')).toBeNull();
    expect(screen.getByTestId('plain-text').textContent).toBe('A child runs.');
  });

  it.each([
    ['a node selection with Backspace', 'node', 'Backspace'],
    ['a caret before the atom with Delete', 'before', 'Delete'],
    ['a caret after the atom with Backspace', 'after', 'Backspace'],
  ])('removes %s without deleting adjacent prose', (_name, selection, key) => {
    const onChange = vi.fn();
    const editor = new Editor({
      element: document.createElement('div'),
      extensions: [
        Document,
        Paragraph,
        Text,
        cameraPresetExtension(() => ({
          moveId: 'tracking_shot',
          moves: VIDEO_CAMERA_MOVES,
          onChange,
        })),
      ],
      content: {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              { type: 'text', text: 'A child runs.' },
              { type: 'cameraPreset', attrs: { moveId: 'tracking_shot' } },
            ],
          },
        ],
      },
    });
    let atomPosition = -1;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'cameraPreset') atomPosition = pos;
    });

    if (selection === 'node') {
      editor.commands.setNodeSelection(atomPosition);
    } else {
      editor.commands.setTextSelection(
        selection === 'before' ? atomPosition : atomPosition + 1
      );
    }
    editor.commands.keyboardShortcut(key);

    let remainingAtoms = 0;
    editor.state.doc.descendants((node) => {
      if (node.type.name === 'cameraPreset') remainingAtoms += 1;
    });
    expect(editor.getText()).toBe('A child runs.');
    expect(remainingAtoms).toBe(0);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(null);
    editor.destroy();
  });

  it('mounts the controlled camera atom after the prose, like a chip the user inserted at the end', async () => {
    render(<Harness />);
    const chip = await screen.findByRole('button', {
      name: 'Switch Camera movement: Tracking Shot',
    });
    const paragraph = chip.closest('p');
    expect(paragraph).not.toBeNull();
    // 正文文本在芯片前面(ProseMirror 会在行内节点后补一个 trailing <br>,不看它)。
    const atom = paragraph!.querySelector('[data-camera-preset-node]');
    expect(atom).not.toBeNull();
    const nodes = [...paragraph!.childNodes];
    const textAt = nodes.findIndex((node) => node.textContent?.includes('A child runs.'));
    const atomAt = nodes.findIndex((node) => node === atom || (node as Element).contains?.(atom));
    expect(textAt).toBeGreaterThanOrEqual(0);
    expect(atomAt).toBeGreaterThan(textAt);
  });

  it('collapses duplicate camera atoms to the first document position', () => {
    const editor = new Editor({
      element: document.createElement('div'),
      extensions: [
        Document,
        Paragraph,
        Text,
        cameraPresetExtension(() => ({
          moveId: 'tracking_shot',
          moves: VIDEO_CAMERA_MOVES,
          onChange: () => {},
        })),
      ],
      content: {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              { type: 'cameraPreset', attrs: { moveId: 'tracking_shot' } },
              { type: 'text', text: 'A child runs.' },
            ],
          },
        ],
      },
    });

    editor.commands.insertContentAt(2, {
      type: 'cameraPreset',
      attrs: { moveId: 'pan_left' },
    });

    const moveIds: string[] = [];
    editor.state.doc.descendants((node) => {
      if (node.type.name === 'cameraPreset') {
        moveIds.push(node.attrs.moveId as string);
      }
    });
    expect(moveIds).toEqual(['tracking_shot']);
    editor.destroy();
  });

  it('replaces, clears, and reinserts from external controlled state without feedback', async () => {
    const onCameraChange = vi.fn();
    render(<Harness onCameraChange={onCameraChange} />);
    const editorElement = screen.getByRole('textbox', { name: 'Prompt' });
    expect(onCameraChange).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Set Zoom In' }));
    await screen.findByRole('button', {
      name: 'Switch Camera movement: Zoom In',
    });
    expect(document.querySelectorAll('[data-camera-preset-node]')).toHaveLength(
      1
    );
    expect(screen.getByRole('textbox', { name: 'Prompt' })).toBe(editorElement);
    expect(onCameraChange).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Replace Text' }));
    await waitFor(() => {
      expect(screen.getByTestId('plain-text').textContent).toBe(
        'A child jumps.'
      );
      expect(
        document.querySelectorAll('[data-camera-preset-node]')
      ).toHaveLength(1);
    });

    fireEvent.click(screen.getByRole('button', { name: 'Clear Camera' }));
    await waitFor(() => {
      expect(document.querySelector('[data-camera-preset-node]')).toBeNull();
    });
    expect(onCameraChange).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Set Tracking Shot' }));
    await screen.findByRole('button', {
      name: 'Switch Camera movement: Tracking Shot',
    });
    expect(document.querySelectorAll('[data-camera-preset-node]')).toHaveLength(
      1
    );
    expect(onCameraChange).not.toHaveBeenCalled();

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Switch Camera movement: Tracking Shot',
      })
    );
    fireEvent.click(screen.getByRole('option', { name: 'Pan Left' }));
    await waitFor(() => {
      expect(onCameraChange).toHaveBeenCalledTimes(1);
    });
    expect(onCameraChange).toHaveBeenLastCalledWith('pan_left');
  });

  it('removes document listeners and its body portal when unmounted', async () => {
    const addListener = vi.spyOn(document, 'addEventListener');
    const removeListener = vi.spyOn(document, 'removeEventListener');
    const { unmount } = render(<Harness />);

    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Switch Camera movement: Tracking Shot',
      })
    );
    const mouseDownHandler = addListener.mock.calls.find(
      ([eventName]) => eventName === 'mousedown'
    )?.[1];
    const keyDownHandler = addListener.mock.calls.find(
      ([eventName]) => eventName === 'keydown'
    )?.[1];
    expect(mouseDownHandler).toEqual(expect.any(Function));
    expect(keyDownHandler).toEqual(expect.any(Function));

    unmount();

    expect(removeListener).toHaveBeenCalledWith('mousedown', mouseDownHandler);
    expect(removeListener).toHaveBeenCalledWith('keydown', keyDownHandler);
    expect(document.querySelector('[data-camera-preset-listbox]')).toBeNull();
    addListener.mockRestore();
    removeListener.mockRestore();
  });
});
