'use client';

import { useEffect, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';

import { Link } from '@/core/i18n/navigation';
import { TOOL_CATALOG, type ToolCatalogSection } from '@/config/tools/catalog';
import {
  suiteSlugFromHref,
  toolCardMedia,
} from '@/shared/blocks/ai-tools/assets';
import { toolKeyFromHref } from '@/shared/blocks/home/pinned-tools';
import { OaPin, OaUnpin, OaVideoFill } from '@/shared/blocks/icons/oa';
import { usePinnedTools } from '@/shared/hooks/use-pinned-tools';
import { cn } from '@/shared/lib/utils';

import { SuiteGridView, SuiteListView } from './suite-tool-icons';

/** One catalog, route and pin identity across workbenches and the sidebar. */
export function SuiteToolSwitcher({
  domain,
  selectedSlug,
  container,
  onClose,
  view,
  onViewChange,
}: {
  domain: Extract<ToolCatalogSection['key'], 'video'>;
  selectedSlug: string;
  container?: HTMLElement | null;
  onClose: () => void;
  view: 'list' | 'grid';
  onViewChange: (view: 'list' | 'grid') => void;
}) {
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  useEffect(() => {
    try {
      const stored = window.localStorage.getItem('suite-tool-picker-view');
      if (stored === 'list' || stored === 'grid') onViewChange(stored);
    } catch {
      /* Storage may be unavailable; the current view remains usable. */
    }
  }, [onViewChange]);
  const { isPinned, togglePin } = usePinnedTools();
  const section = TOOL_CATALOG.find((entry) => entry.key === domain)!;
  return (
    <Dialog.Root
      open
      modal={false}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Dialog.Portal container={container ?? undefined}>
        <Dialog.Content
          aria-describedby={undefined}
          onInteractOutside={(event) => {
            if (
              event.target instanceof Element &&
              event.target.closest('[aria-label="Switch tool"]')
            )
              event.preventDefault();
          }}
          className={cn(
            'z-50 flex w-[328px] max-w-full flex-col overflow-hidden rounded-2xl border border-[#d3edf8]/[0.11] bg-[#16181a] shadow-[0_9px_64px_0_rgba(0,0,0,0.45)] backdrop-blur-[20px] outline-none',
            container
              ? 'absolute inset-y-0 left-0'
              : 'fixed top-16 right-2 bottom-2'
          )}
        >
          <header className="flex h-14 shrink-0 items-center gap-1 border-b border-[#d3edf8]/[0.11] px-2.5 py-2">
            <div className="flex shrink-0 items-center justify-center rounded-[12px] p-2.5">
              <OaVideoFill size={20} />
            </div>
            <Dialog.Title className="flex-1 font-sans text-[16px] leading-6 font-semibold tracking-[-0.12px] text-white">
              {section.label}
            </Dialog.Title>
            <Dialog.Close
              aria-label="Close"
              className="flex size-8 cursor-pointer items-center justify-center rounded-full bg-[#ddeaf8]/[0.08] text-white hover:bg-white/15"
            >
              <X size={16} />
            </Dialog.Close>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto pb-2">
            <div className="flex h-10 items-center justify-between py-1 pr-2 pl-4">
              <h2 className="font-sans text-[14px] leading-5 font-semibold text-white">
                {section.label} tools
              </h2>
              <div
                role="group"
                aria-label="Tools view"
                className="flex gap-px rounded-[8px] border border-[#d3edf8]/[0.11] p-0.5"
              >
                {(['list', 'grid'] as const).map((value) => (
                  <button
                    key={value}
                    type="button"
                    aria-label={value === 'list' ? 'List view' : 'Grid view'}
                    aria-pressed={view === value}
                    onClick={() => {
                      onViewChange(value);
                      try {
                        window.localStorage.setItem(
                          'suite-tool-picker-view',
                          value
                        );
                      } catch {
                        /* Retain the in-memory selection. */
                      }
                    }}
                    className={cn(
                      'flex size-7 cursor-pointer items-center justify-center rounded-[6px]',
                      view === value
                        ? 'bg-[#ddeaf8]/[0.08] text-white'
                        : 'text-[#696e77] hover:bg-white/5'
                    )}
                  >
                    {value === 'list' ? (
                      <SuiteListView size={16} />
                    ) : (
                      <SuiteGridView size={16} />
                    )}
                  </button>
                ))}
              </div>
            </div>
            <div
              className={cn(
                'px-2',
                view === 'list'
                  ? 'flex flex-col gap-1'
                  : 'grid grid-cols-2 gap-1.5'
              )}
            >
              {section.cards.map((card) => {
                const pinned = isPinned(toolKeyFromHref(card.href));
                const active = suiteSlugFromHref(card.href) === selectedSlug;
                const media = toolCardMedia(card.mediaKey ?? card.key);
                return (
                  <div
                    key={card.key}
                    className="group relative"
                    onMouseEnter={() => setHoveredKey(card.key)}
                    onMouseLeave={() => setHoveredKey(null)}
                  >
                    <Link
                      href={card.href}
                      replace
                      onClick={onClose}
                      aria-current={active ? 'page' : undefined}
                      className={cn(
                        'relative flex w-full cursor-pointer overflow-hidden text-left transition-colors hover:bg-[#ddeaf8]/[0.08]',
                        view === 'list'
                          ? 'h-[78px] items-center gap-2.5 rounded-[12px] py-1 pr-12 pl-1'
                          : 'flex-col gap-1.5 rounded-[12px] bg-[#d8f4f6]/[0.04] p-1.5',
                        active && 'ring-[1.5px] ring-[#fb23c2] ring-inset'
                      )}
                    >
                      {view === 'grid' && (
                        <>
                          <div
                            className="pointer-events-none absolute inset-0 rounded-[20px] group-hover:opacity-0"
                            style={{ background: gridSurface(false) }}
                          />
                          <div
                            className="pointer-events-none absolute inset-0 rounded-[20px] opacity-0 transition-opacity group-hover:opacity-100"
                            style={{ background: gridSurface(true) }}
                          />
                          <div className="pointer-events-none absolute inset-[1.5px] rounded-[18.5px] bg-[#1a1a1a]" />
                        </>
                      )}
                      <div
                        className={cn(
                          'relative shrink-0 overflow-hidden bg-[#16181a]',
                          view === 'list'
                            ? 'size-16 rounded-[10px]'
                            : 'aspect-square w-full rounded-2xl'
                        )}
                      >
                        {media && (
                          <>
                            <img
                              src={media.poster}
                              alt={card.title}
                              className="size-full object-cover"
                            />
                            {hoveredKey === card.key && (
                              <video
                                src={media.video}
                                poster={media.poster}
                                autoPlay
                                muted
                                loop
                                playsInline
                                ref={(element) => {
                                  if (!element) return;
                                  element.muted = true;
                                  void element.play().catch(() => undefined);
                                }}
                                className="absolute inset-0 size-full object-cover"
                              />
                            )}
                          </>
                        )}
                      </div>
                      <div
                        className={cn(
                          'relative flex min-w-0 flex-1 flex-col justify-center gap-1',
                          view === 'grid' && 'w-full px-2 py-1'
                        )}
                      >
                        <div className="flex min-w-0 items-center gap-1">
                          <span className="font-display truncate text-[13px] leading-5 font-semibold text-white group-hover:text-[#ff6cda]">
                            {card.title}
                          </span>
                          {(card.isHot || (card.isNew && view === 'list')) && (
                            <span
                              className={cn(
                                'flex h-4 shrink-0 items-center justify-center rounded-[8px] font-extrabold shadow-[inset_0_1px_0_0_rgba(255,255,255,0.2)]',
                                card.isHot
                                  ? 'font-display w-8 bg-[#fb23c2] px-1 text-[11px] leading-4 tracking-[0.05px] text-white'
                                  : 'w-[34px] bg-[#bfff40] font-sans text-[9px] leading-[9px] tracking-[-0.3px] text-black'
                              )}
                              style={
                                card.isHot
                                  ? { fontVariationSettings: '"opsz" 96, "wdth" 100' }
                                  : undefined
                              }
                            >
                              {card.isHot ? 'HOT' : 'NEW'}
                            </span>
                          )}
                        </div>
                        {view === 'list' && (
                          <span className="truncate text-[12px] leading-4 tracking-[0.05px] text-[#696e77]">
                            {card.description}
                          </span>
                        )}
                      </div>
                    </Link>
                    {view === 'grid' && card.isNew && (
                      <span className="pointer-events-none absolute top-0 left-0 flex h-4 w-[34px] items-center justify-center rounded-[8px] bg-[#bfff40] px-[5px] py-0.5 font-sans text-[9px] leading-[9px] font-extrabold tracking-[-0.3px] text-black shadow-[inset_0_1px_0_0_rgba(255,255,255,0.2)]">
                        NEW
                      </span>
                    )}
                    <button
                      type="button"
                      aria-label={
                        pinned ? 'Unpin from sidebar' : 'Pin to sidebar'
                      }
                      aria-pressed={pinned}
                      onClick={() => togglePin(toolKeyFromHref(card.href))}
                      className={cn(
                        'absolute flex size-8 cursor-pointer items-center justify-center rounded-[8px] transition-opacity',
                        view === 'list'
                          ? 'top-[23px] right-2 hover:bg-white/10'
                          : 'top-[10px] right-[10px] bg-black/95 hover:bg-black/60 active:bg-black/70',
                        pinned
                          ? 'text-[#fb23c2]'
                          : 'text-white opacity-0 group-hover:opacity-100 focus-visible:opacity-100 max-md:opacity-100'
                      )}
                    >
                      {pinned ? <OaUnpin size={16} /> : <OaPin size={16} />}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function gridSurface(hover: boolean) {
  const solid = hover ? 'rgb(251,35,194)' : 'rgba(211,237,248,0.11)';
  const soft = hover ? 'rgba(251,35,194,0.3)' : 'rgba(255,255,255,0.1)';
  const clear = hover ? 'rgba(251,35,194,0)' : 'rgba(255,255,255,0)';
  return `linear-gradient(0deg,rgba(214,225,255,0.02),rgba(214,225,255,0.02)),linear-gradient(135deg,${solid} 0%,${soft} 6.15%,${clear} 20.09%),linear-gradient(315deg,${solid} 0%,${soft} 6.82%,${clear} 18.46%)`;
}
