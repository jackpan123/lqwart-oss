'use client';

import type { ReactNode } from 'react';

import { suiteToolMedia } from '@/shared/blocks/ai-tools/assets';

import { SuiteArrowRight } from './suite-tool-icons';

/** Current Suite tool banner; tutorial controls stay separate from the switch target. */
export function SuiteToolHeader({
  slug,
  title,
  onSwitch,
  children,
}: {
  slug: string;
  title: string;
  onSwitch: () => void;
  children?: ReactNode;
}) {
  const poster = suiteToolMedia(slug)?.poster;
  return (
    <header className="group/tool-header relative mx-2 mb-2 flex h-16 shrink-0 overflow-hidden rounded-[16px] bg-[#d6e1ff]/[0.04]">
      <div className="pointer-events-none absolute inset-0">
        {poster && (
          <img
            src={poster}
            alt=""
            className="absolute inset-0 size-full scale-125 object-cover opacity-80 blur-2xl saturate-125"
          />
        )}
        <div className="absolute inset-0 bg-[linear-gradient(90deg,rgba(9,15,25,0.58)_0%,rgba(9,15,25,0.34)_48%,rgba(2,20,42,0.64)_100%)]" />
      </div>
      <button
        type="button"
        aria-label="Switch tool"
        onClick={onSwitch}
        className="absolute inset-0 cursor-pointer rounded-[16px] focus-visible:ring-2 focus-visible:ring-[#fb23c2] focus-visible:outline-none"
      />
      <div className="pointer-events-none relative z-[1] flex min-w-0 flex-1 items-center gap-3 py-2 pr-3 pl-2">
        <div className="size-12 shrink-0 overflow-hidden rounded-[12px] bg-[#16181a]">
          {poster && (
            <img src={poster} alt={title} className="size-full object-cover" />
          )}
        </div>
        <div className="flex min-w-0 flex-1 items-center gap-1">
          <h1 className="truncate font-sans text-[16px] leading-6 font-semibold tracking-[-0.12px] text-white">
            {title}
          </h1>
          <div className="pointer-events-auto flex shrink-0">{children}</div>
        </div>
        <SuiteArrowRight
          size={20}
          className="shrink-0 text-white/50 transition-colors group-hover/tool-header:text-white"
        />
      </div>
    </header>
  );
}
