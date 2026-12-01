'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Node as TiptapNode } from '@tiptap/core';
import { NodeSelection, Plugin } from '@tiptap/pm/state';
import {
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type ReactNodeViewProps,
} from '@tiptap/react';
import { createPortal } from 'react-dom';

import { CameraMoveThumbnail } from '@/shared/blocks/video-suite/camera-move-thumbnail';

export interface PromptCameraMove {
  id: string;
  label: string;
  imageKey: string;
  stillImageKey: string;
}

export interface PromptCameraPresetConfig {
  moveId: string | null;
  moves: readonly PromptCameraMove[];
  onChange: (id: string | null) => void;
}

interface CameraPresetExtensionOptions {
  getConfig: () => PromptCameraPresetConfig | undefined;
}

function CameraPresetNodeView({
  node,
  extension,
  updateAttributes,
  deleteNode,
}: ReactNodeViewProps) {
  const options = extension.options as CameraPresetExtensionOptions;
  const config = options.getConfig();
  const move = config?.moves.find((entry) => entry.id === node.attrs.moveId);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const listboxId = useId();
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState({
    left: 0,
    top: 0,
    width: 200,
    maxHeight: 250,
  });

  useLayoutEffect(() => {
    if (!open || !buttonRef.current) return;

    const updatePosition = () => {
      const button = buttonRef.current;
      if (!button) return;

      const rect = button.getBoundingClientRect();
      const visualViewport = window.visualViewport;
      const viewportLeft = visualViewport?.offsetLeft ?? 0;
      const viewportTop = visualViewport?.offsetTop ?? 0;
      const viewportWidth = visualViewport?.width ?? window.innerWidth;
      const viewportHeight = visualViewport?.height ?? window.innerHeight;
      const viewportRight = viewportLeft + viewportWidth;
      const viewportBottom = viewportTop + viewportHeight;
      const margin = 8;
      const gap = 6;
      const width = Math.min(200, Math.max(0, viewportWidth - margin * 2));
      const minLeft = viewportLeft + margin;
      const maxLeft = Math.max(minLeft, viewportRight - margin - width);
      const left = Math.min(Math.max(rect.left, minLeft), maxLeft);
      const desiredHeight = Math.min(
        250,
        Math.max(0, viewportHeight - margin * 2)
      );
      const spaceBelow = Math.max(
        0,
        viewportBottom - margin - (rect.bottom + gap)
      );
      const spaceAbove = Math.max(0, rect.top - gap - (viewportTop + margin));
      const placeAbove = spaceBelow < desiredHeight && spaceAbove > spaceBelow;
      const maxHeight = Math.min(
        desiredHeight,
        placeAbove ? spaceAbove : spaceBelow
      );
      const top = placeAbove
        ? Math.max(viewportTop + margin, rect.top - gap - maxHeight)
        : Math.min(
            rect.bottom + gap,
            Math.max(viewportTop + margin, viewportBottom - margin - maxHeight)
          );

      setPosition({ left, top, width, maxHeight });
    };

    updatePosition();
    const resizeObserver =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(updatePosition);
    resizeObserver?.observe(buttonRef.current);
    const layoutRoot = buttonRef.current.closest('[contenteditable="true"]');
    if (layoutRoot) resizeObserver?.observe(layoutRoot);
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    window.visualViewport?.addEventListener('resize', updatePosition);
    window.visualViewport?.addEventListener('scroll', updatePosition);
    return () => {
      resizeObserver?.disconnect();
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
      window.visualViewport?.removeEventListener('resize', updatePosition);
      window.visualViewport?.removeEventListener('scroll', updatePosition);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!open || !config || !move) return;
    const selectedIndex = config.moves.findIndex(
      (entry) => entry.id === move.id
    );
    const option = optionRefs.current[Math.max(0, selectedIndex)];
    option?.focus({ preventScroll: true });
    option?.scrollIntoView?.({ block: 'nearest' });
  }, [config, move, open]);

  useEffect(() => {
    if (!open || typeof document === 'undefined') return;

    const closeOutside = (event: MouseEvent) => {
      const target = event.target;
      if (target instanceof Node && buttonRef.current?.contains(target)) return;
      if (
        target instanceof Element &&
        target.closest('[data-camera-preset-listbox]')
      ) {
        return;
      }
      setOpen(false);
    };
    const closeEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setOpen(false);
      buttonRef.current?.focus();
    };

    document.addEventListener('mousedown', closeOutside);
    document.addEventListener('keydown', closeEscape);
    return () => {
      document.removeEventListener('mousedown', closeOutside);
      document.removeEventListener('keydown', closeEscape);
    };
  }, [open]);

  const replace = (nextId: string) => {
    updateAttributes({ moveId: nextId });
    options.getConfig()?.onChange(nextId);
    setOpen(false);
    buttonRef.current?.focus();
  };

  return (
    <NodeViewWrapper as="span" data-camera-preset-node contentEditable={false}>
      {config && move ? (
        <>
          <button
            ref={buttonRef}
            type="button"
            tabIndex={-1}
            data-camera-preset-trigger
            aria-label={`Switch Camera movement: ${move.label}`}
            aria-haspopup="listbox"
            aria-expanded={open}
            aria-controls={listboxId}
            onClick={() => setOpen((value) => !value)}
            onKeyDown={(event) => {
              if (event.key !== 'Backspace' && event.key !== 'Delete') return;
              event.preventDefault();
              deleteNode();
              options.getConfig()?.onChange(null);
            }}
            className="inline-flex items-center gap-1 rounded bg-[#d6e1ff]/[0.04] align-middle text-[13px] leading-4 text-[#696e77]"
          >
            <span className="size-4 shrink-0 overflow-hidden rounded-sm">
              <CameraMoveThumbnail move={move} size="fill" />
            </span>
            @{move.label}
            <span aria-hidden="true" className="text-[12px] opacity-60">
              ⌄
            </span>
          </button>

          {open &&
            typeof document !== 'undefined' &&
            createPortal(
              <div
                id={listboxId}
                data-camera-preset-listbox
                role="listbox"
                aria-label="Switch camera movement"
                style={{
                  left: position.left,
                  top: position.top,
                  width: position.width,
                  maxHeight: position.maxHeight,
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    const activeOption = optionRefs.current.find(
                      (option) => option === document.activeElement
                    );
                    if (!activeOption) return;
                    event.preventDefault();
                    activeOption.click();
                    return;
                  }
                  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') {
                    return;
                  }
                  event.preventDefault();
                  const currentIndex = optionRefs.current.indexOf(
                    document.activeElement as HTMLButtonElement
                  );
                  const selectedIndex = config.moves.findIndex(
                    (entry) => entry.id === move.id
                  );
                  const startIndex =
                    currentIndex >= 0
                      ? currentIndex
                      : Math.max(0, selectedIndex);
                  const delta = event.key === 'ArrowDown' ? 1 : -1;
                  const nextIndex =
                    (startIndex + delta + config.moves.length) %
                    config.moves.length;
                  const nextOption = optionRefs.current[nextIndex];
                  nextOption?.focus();
                  nextOption?.scrollIntoView?.({ block: 'nearest' });
                }}
                className="fixed z-[70] overflow-y-auto rounded-[12px] bg-[#1c1e21] shadow-lg"
              >
                {config.moves.map((option, index) => {
                  const selected = option.id === move.id;

                  return (
                    <button
                      key={option.id}
                      ref={(element) => {
                        optionRefs.current[index] = element;
                      }}
                      type="button"
                      role="option"
                      aria-label={option.label}
                      aria-selected={selected}
                      onClick={() => replace(option.id)}
                      className={`flex h-10 w-full items-center gap-2 rounded-[8px] p-2 text-left text-[12px] leading-4 ${
                        selected
                          ? 'bg-white/[0.08] text-white'
                          : 'text-[#b0b4ba] hover:bg-white/[0.05]'
                      }`}
                    >
                      <span className="size-6 shrink-0 overflow-hidden rounded-sm">
                        <CameraMoveThumbnail move={option} size="fill" />
                      </span>
                      <span className="truncate">{option.label}</span>
                    </button>
                  );
                })}
              </div>,
              document.body
            )}
        </>
      ) : null}
    </NodeViewWrapper>
  );
}

const CameraPresetNode = TiptapNode.create<CameraPresetExtensionOptions>({
  name: 'cameraPreset',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addOptions() {
    return { getConfig: () => undefined };
  },
  addAttributes() {
    return { moveId: { default: null } };
  },
  parseHTML() {
    return [{ tag: 'span[data-camera-preset-node]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['span', { ...HTMLAttributes, 'data-camera-preset-node': '' }];
  },
  renderText() {
    return '';
  },
  addKeyboardShortcuts() {
    const openCameraPreset = () => {
      const { selection } = this.editor.state;
      if (
        !(selection instanceof NodeSelection) ||
        selection.node.type.name !== this.name
      ) {
        return false;
      }

      const nodeDOM = this.editor.view.nodeDOM(selection.from);
      if (!(nodeDOM instanceof Element)) return false;
      const trigger = nodeDOM.matches('[data-camera-preset-trigger]')
        ? nodeDOM
        : nodeDOM.querySelector('[data-camera-preset-trigger]');
      if (!(trigger instanceof HTMLButtonElement)) return false;

      trigger.focus();
      trigger.click();
      return true;
    };

    const removeCameraPreset = (direction: 'backward' | 'forward') => {
      const { selection } = this.editor.state;
      let from: number | null = null;
      let nodeSize = 0;

      if (
        selection instanceof NodeSelection &&
        selection.node.type.name === this.name
      ) {
        from = selection.from;
        nodeSize = selection.node.nodeSize;
      } else if (selection.empty) {
        const adjacentNode =
          direction === 'backward'
            ? selection.$from.nodeBefore
            : selection.$from.nodeAfter;
        if (adjacentNode?.type.name !== this.name) return false;

        nodeSize = adjacentNode.nodeSize;
        from =
          direction === 'backward'
            ? selection.from - adjacentNode.nodeSize
            : selection.from;
      }

      if (from === null) return false;
      const removed = this.editor.commands.command(({ dispatch, tr }) => {
        if (dispatch) tr.delete(from, from + nodeSize);
        return true;
      });
      if (removed) this.options.getConfig()?.onChange(null);
      return removed;
    };

    return {
      Enter: openCameraPreset,
      Space: openCameraPreset,
      Backspace: () => removeCameraPreset('backward'),
      Delete: () => removeCameraPreset('forward'),
    };
  },
  addProseMirrorPlugins() {
    return [
      new Plugin({
        appendTransaction: (transactions, _oldState, newState) => {
          if (!transactions.some((transaction) => transaction.docChanged)) {
            return null;
          }

          const positions: number[] = [];
          newState.doc.descendants((node, pos) => {
            if (node.type.name === this.name) positions.push(pos);
          });
          if (positions.length < 2) return null;

          const transaction = newState.tr;
          for (const pos of positions.slice(1).reverse()) {
            const node = transaction.doc.nodeAt(pos);
            if (node?.type.name === this.name) {
              transaction.delete(pos, pos + node.nodeSize);
            }
          }
          return transaction.docChanged ? transaction : null;
        },
      }),
    ];
  },
  addNodeView() {
    return ReactNodeViewRenderer(CameraPresetNodeView);
  },
});

export function cameraPresetExtension(
  getConfig: () => PromptCameraPresetConfig | undefined
) {
  return CameraPresetNode.configure({ getConfig });
}
