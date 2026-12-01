'use client';

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { X } from 'lucide-react';
import { createPortal } from 'react-dom';

import { CameraMoveThumbnail } from './camera-move-thumbnail';
import { VIDEO_CAMERA_MOVES } from './camera-movement';

interface Placement {
  left: number;
  top: number;
  width: number;
  height: number;
  sheet: boolean;
}

const subscribeToClientMount = () => () => {};
const getClientSnapshot = () => true;
const getServerSnapshot = () => false;

const getPlacement = (anchor: HTMLElement | null): Placement | null => {
  if (!anchor || typeof window === 'undefined') return null;

  const anchorRect = anchor.getBoundingClientRect();
  const panelLeft = anchorRect.left + 2;
  /*
   * 此前写死 604 只排得下 5 列。右侧放不下 800 时退到 604,再放不下走底部抽屉。
   */
  const width =
    panelLeft + 800 + 16 <= window.innerWidth
      ? 800
      : panelLeft + 604 + 16 <= window.innerWidth
        ? 604
        : null;
  const desktop = window.innerWidth >= 900 && panelLeft >= 0 && width !== null;

  if (desktop && width !== null) {
    return {
      left: panelLeft,
      top: Math.max(0, Math.min(anchorRect.top, window.innerHeight)),
      width,
      height: Math.max(0, window.innerHeight - anchorRect.top),
      sheet: false,
    };
  }

  const sheetTop = Math.min(
    window.innerHeight,
    Math.max(0, Math.max(64, Math.round(window.innerHeight * 0.25)))
  );

  return {
    left: Math.min(8, Math.max(0, window.innerWidth)),
    top: sheetTop,
    width: Math.max(0, window.innerWidth - 16),
    height: Math.max(
      0,
      Math.min(window.innerHeight - 72, Math.round(window.innerHeight * 0.75))
    ),
    sheet: true,
  };
};

export function CameraMovementPopover({
  anchor,
  selectedId,
  onSelect,
  onClose,
}: {
  anchor: HTMLElement | null;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onClose: () => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const previouslyFocusedRef = useRef<HTMLElement | null>(null);
  const mounted = useSyncExternalStore(
    subscribeToClientMount,
    getClientSnapshot,
    getServerSnapshot
  );
  const [placement, setPlacement] = useState<Placement | null>(null);

  useLayoutEffect(() => {
    const updatePlacement = () => {
      // Position is derived from the live anchor rect and viewport on every resize.
      setPlacement(getPlacement(anchor));
    };

    updatePlacement();
    const resizeObserver =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(updatePlacement);
    if (anchor) resizeObserver?.observe(anchor);
    window.addEventListener('resize', updatePlacement);
    window.addEventListener('scroll', updatePlacement, true);
    window.visualViewport?.addEventListener('resize', updatePlacement);
    window.visualViewport?.addEventListener('scroll', updatePlacement);
    return () => {
      resizeObserver?.disconnect();
      window.removeEventListener('resize', updatePlacement);
      window.removeEventListener('scroll', updatePlacement, true);
      window.visualViewport?.removeEventListener('resize', updatePlacement);
      window.visualViewport?.removeEventListener('scroll', updatePlacement);
    };
  }, [anchor]);

  useLayoutEffect(() => {
    const activeElement = document.activeElement;
    previouslyFocusedRef.current =
      activeElement instanceof HTMLElement ? activeElement : null;

    return () => {
      const previouslyFocused = previouslyFocusedRef.current;
      if (previouslyFocused?.isConnected) {
        previouslyFocused.focus({ preventScroll: true });
      }
    };
  }, []);

  const panelVisible = mounted && placement !== null;

  useLayoutEffect(() => {
    if (panelVisible) closeButtonRef.current?.focus({ preventScroll: true });
  }, [panelVisible]);

  useEffect(() => {
    const handleMouseDown = (event: MouseEvent) => {
      if (panelRef.current?.contains(event.target as Node)) return;
      onClose();
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };

    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [onClose]);

  if (typeof document === 'undefined' || !mounted || !placement) return null;

  return createPortal(
    <div
      ref={panelRef}
      role="dialog"
      aria-modal="false"
      aria-label="Camera movement"
      data-sheet={placement.sheet}
      style={{
        position: 'fixed',
        zIndex: 50,
        left: placement.left,
        top: placement.top,
        width: placement.width,
        height: placement.height,
      }}
      className={`flex flex-col overflow-hidden border border-white/10 bg-[#111214] text-white shadow-[0_18px_70px_rgba(0,0,0,0.62)] ${
        placement.sheet ? 'rounded-t-[20px] rounded-b-none' : 'rounded-[20px]'
      }`}
    >
      <header className="flex h-14 shrink-0 items-center justify-end px-4">
        <button
          ref={closeButtonRef}
          type="button"
          aria-label="Close camera movement"
          onClick={onClose}
          className="flex size-8 cursor-pointer items-center justify-center rounded-full text-white/65 transition-colors hover:bg-white/10 hover:text-white"
        >
          <X aria-hidden="true" size={20} />
        </button>
      </header>

      <div
        className={`@container min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 ${
          placement.sheet
            ? 'pb-[calc(1.25rem+env(safe-area-inset-bottom))]'
            : 'pb-5'
        }`}
      >
        <h2 className="text-[28px] leading-8 font-semibold tracking-[-0.02em]">
          <span data-camera-title-prefix className="text-white">
            Camera{' '}
          </span>
          <span
            data-camera-movement-gradient
            className="bg-gradient-to-r from-[#f6d7ff] via-[#d8c2ff] to-[#89c7ff] bg-clip-text text-transparent"
          >
            movement
          </span>
        </h2>
        <p className="mt-2 max-w-[520px] text-[12px] leading-4 text-white/55">
          Choose a camera movement effect to add motion and cinematic style to
          your generated video.
        </p>
        <p className="mt-4 w-full rounded-[10px] bg-[#ffd53d]/10 px-3 py-2 text-[12px] leading-4 text-[#ffd53d]">
          Note: The camera movement template works best when using Kling Omni or
          Seedance 2.0.
        </p>

        <div className="mt-4 grid grid-cols-3 gap-1 @min-[420px]:grid-cols-4 @min-[560px]:grid-cols-5 @min-[700px]:grid-cols-6">
          {VIDEO_CAMERA_MOVES.map((move) => (
            <button
              key={move.id}
              type="button"
              aria-label={move.label}
              aria-pressed={selectedId === move.id}
              onClick={() => onSelect(move.id)}
              className="group min-w-0 cursor-pointer rounded-[12px] p-1 text-white outline-none focus-visible:ring-2 focus-visible:ring-[#a78bfa]"
            >
              <span
                className={`block aspect-square overflow-hidden rounded-[12px] border transition-colors ${
                  selectedId === move.id
                    ? 'border-[#c4a7ff] ring-1 ring-[#c4a7ff]'
                    : 'border-white/10 group-hover:border-white/30'
                }`}
              >
                <CameraMoveThumbnail
                  move={move}
                  size="fill"
                  className="rounded-[12px]"
                />
              </span>
              <span className="mt-1 block truncate text-center text-[12px] leading-4 text-white/80">
                {move.label}
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>,
    document.body
  );
}
