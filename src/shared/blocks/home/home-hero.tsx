'use client';

/**
 * Home hero: heading, an Agents | Tools switch and the two views. The switch is
 * local state (not in the URL), so the page stays statically renderable.
 */
import { useState, type ReactNode } from 'react';

import { OaDockChat } from '@/shared/blocks/icons/oa';
import { cn } from '@/shared/lib/utils';

import { HomeComposer } from './home-composer';
import { HomeToolsView } from './home-tools-view';

export type HomeHeroView = 'chat' | 'tools';

/** Heading for each view. */
export const HOME_HERO_TITLES: Record<HomeHeroView, string> = {
  chat: 'What would you like to create?',
  tools: 'Pick a tool to get started',
};

/** Four-point star icon for the Tools tab (drawn as SVG so it does not depend on the font). */
function FourPointStar({ size = 18 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden
      className="shrink-0"
    >
      <path d="M12 2 14 10 22 12 14 14 12 22 10 14 2 12 10 10Z" />
    </svg>
  );
}

function ViewTab({
  active,
  icon,
  children,
  onClick,
}: {
  active: boolean;
  icon: ReactNode;
  children: ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={cn(
        'flex h-[38px] cursor-pointer items-center gap-2 rounded-full px-4 text-[16px] leading-6 font-medium whitespace-nowrap transition-colors duration-200',
        active
          ? 'bg-[rgba(221,234,248,0.16)] text-white'
          : 'text-[#b0b4ba] hover:text-white'
      )}
    >
      {icon}
      {children}
    </button>
  );
}

export function HomeHero() {
  const [view, setView] = useState<HomeHeroView>('chat');

  return (
    <section
      data-testid="home-hero"
      data-view={view}
      className="flex w-full flex-col items-center pt-2 md:pt-12"
    >
      <h1 className="font-display text-center text-[36px] leading-10 font-semibold tracking-[-0.72px] text-white">
        {HOME_HERO_TITLES[view]}
      </h1>

      <div
        role="tablist"
        aria-label="Agents or Tools"
        className="mt-[22px] flex items-center rounded-full bg-[rgba(221,234,248,0.08)] p-1"
      >
        <ViewTab
          active={view === 'chat'}
          icon={<OaDockChat size={18} className="shrink-0" />}
          onClick={() => setView('chat')}
        >
          Agents
        </ViewTab>
        <ViewTab
          active={view === 'tools'}
          icon={<FourPointStar />}
          onClick={() => setView('tools')}
        >
          Tools
        </ViewTab>
      </div>

      {view === 'chat' ? (
        <div className="mt-9 flex w-full flex-col items-center">
          <HomeComposer />
        </div>
      ) : (
        <HomeToolsView className="mt-9" />
      )}
    </section>
  );
}
