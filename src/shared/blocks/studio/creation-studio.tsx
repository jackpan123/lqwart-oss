'use client';

import Image from 'next/image';
import {
  AudioLines,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
  Globe,
  Image as ImageIcon,
  Info,
  LayoutGrid,
  LayoutTemplate,
  Pin,
  Plus,
  Tag,
  UserRound,
  Video,
  type LucideIcon,
} from 'lucide-react';

import { Link } from '@/core/i18n/navigation';
import { useAppContext } from '@/shared/contexts/app';

import { studioImage, STUDIOS } from './data';
import type { StudioQuickStart } from './types';

const DOCK_ENTRIES: {
  key: string;
  label: string;
  href: string;
  icon: LucideIcon;
}[] = [
  { key: 'video', label: 'Video', href: '/ai-video-generator', icon: Video },
  {
    key: 'image',
    label: 'Image',
    href: '/suite/image',
    icon: ImageIcon,
  },
  { key: 'character', label: 'Character', href: '/suite/character', icon: UserRound },
  { key: 'world', label: 'World', href: '/world', icon: Globe },
  {
    key: 'audio',
    label: 'Audio',
    href: '/ai-music-generator',
    icon: AudioLines,
  },
];

const IDLE_PILLS: { label: string; icon: LucideIcon }[] = [
  { label: 'Labels', icon: Tag },
  { label: 'Folders', icon: Folder },
  { label: 'Templates', icon: LayoutTemplate },
];

function QuickStartCard({
  quickStart,
  onSelect,
}: {
  quickStart: StudioQuickStart;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className="group relative aspect-[3/4] cursor-pointer overflow-hidden rounded-[12px] border border-white/[0.06]"
    >
      <Image
        src={studioImage(quickStart.seed, 360, 480)}
        alt={quickStart.title}
        fill
        sizes="140px"
        unoptimized
        className="object-cover transition group-hover:scale-105"
      />
      <span className="absolute inset-x-0 bottom-0 flex h-8 items-center truncate bg-black/70 px-2 text-[12px] font-semibold text-white backdrop-blur">
        {quickStart.title}
      </span>
      {quickStart.badge === 'new' && (
        <span className="absolute top-2 left-2 rounded-[6px] bg-[#ffd66b] px-1.5 py-0.5 text-[11px] font-bold text-black">
          New
        </span>
      )}
      {quickStart.pinned && (
        <span className="absolute top-2 right-2 flex size-[22px] items-center justify-center rounded-full bg-[#f050c0] text-white">
          <Pin size={12} className="rotate-45" />
        </span>
      )}
    </button>
  );
}

function StudioDock({ studioKey }: { studioKey: 'world' | 'character' }) {
  return (
    <div className="mb-1 flex items-center gap-1 self-center rounded-full border border-white/[0.06] bg-[#101112] p-1">
      {DOCK_ENTRIES.map((entry) => {
        const Icon = entry.icon;

        if (entry.key === studioKey) {
          return (
            <div
              key={entry.key}
              className="flex h-9 items-center gap-1.5 rounded-full bg-[#edeef0] px-3 text-black"
            >
              <Icon size={15} />
              <span className="text-[13px] font-semibold">{entry.label}</span>
            </div>
          );
        }

        return (
          <Link
            key={entry.key}
            href={entry.href}
            aria-label={entry.label}
            className="flex size-9 items-center justify-center rounded-full text-[#9ba1a6] transition-colors hover:bg-white/5 hover:text-white"
          >
            <Icon size={15} />
          </Link>
        );
      })}
    </div>
  );
}

export function CreationStudio({
  studioKey,
}: {
  studioKey: 'world' | 'character';
}) {
  const studio = STUDIOS[studioKey];
  const StudioIcon = studio.icon;
  const { user, setIsShowSignModal } = useAppContext();

  const requireSignIn = () => {
    if (!user) {
      setIsShowSignModal(true);
    }
  };

  return (
    <div className="flex min-h-full">
      {/* left pane */}
      <div className="flex w-[420px] max-w-[40%] shrink-0 flex-col border-r border-white/[0.06] px-4 py-4">
        {/* title row */}
        <div className="flex items-center gap-2">
          <span className="flex size-[22px] items-center justify-center rounded-full bg-[linear-gradient(135deg,#ff3bcd,#a855f7)]">
            <StudioIcon size={14} className="text-white" />
          </span>
          <span className="text-[15px] font-semibold text-white">
            {studio.label}
          </span>
          <Info size={14} className="ml-auto text-[#9ba1a6]" />
        </div>

        {/* create / browse cards */}
        <div className="mt-3 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={requireSignIn}
            className="flex h-[88px] cursor-pointer flex-col items-center justify-center gap-2 rounded-[12px] bg-white/5 transition-colors hover:bg-white/10"
          >
            <span className="flex size-7 items-center justify-center rounded-full bg-[linear-gradient(135deg,#ff3bcd,#a855f7)]">
              <StudioIcon size={14} className="text-white" />
            </span>
            <span className="flex items-center gap-1 text-[13px] font-medium text-white">
              Create {studio.label}
              <Plus size={14} className="text-[#9ba1a6]" />
            </span>
          </button>
          <Link
            href="/suite/characters-and-worlds"
            className="flex h-[88px] flex-col items-center justify-center gap-2 rounded-[12px] bg-white/5 transition-colors hover:bg-white/10"
          >
            <span className="flex size-7 items-center justify-center rounded-full bg-white/10">
              <FolderOpen size={14} className="text-white" />
            </span>
            <span className="flex items-center gap-1 text-[13px] font-medium text-white">
              Browse Library
              <ChevronRight size={14} className="text-[#9ba1a6]" />
            </span>
          </Link>
        </div>

        {/* quick starts */}
        <h3 className="mt-5 mb-2 text-[12px] font-semibold text-white">
          Quick Starts
        </h3>
        <div className="grid grid-cols-3 gap-2">
          {studio.quickStarts.map((quickStart) => (
            <QuickStartCard
              key={quickStart.key}
              quickStart={quickStart}
              onSelect={requireSignIn}
            />
          ))}
        </div>

        <div className="flex-1" />

        <StudioDock studioKey={studioKey} />
      </div>

      {/* right pane */}
      <div className="min-w-0 flex-1 px-5 py-4">
        {/* toolbar */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            className="flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-[#edeef0] px-3 text-[13px] font-semibold text-[#111113]"
          >
            <LayoutGrid size={14} />
            Unsorted
            <ChevronDown size={12} />
          </button>
          {IDLE_PILLS.map((pill) => {
            const Icon = pill.icon;
            return (
              <button
                key={pill.label}
                type="button"
                className="flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3 text-[13px] font-semibold text-[#edeef0] transition-colors hover:bg-white/10"
              >
                <Icon size={14} />
                {pill.label}
              </button>
            );
          })}
        </div>

        {/* create panel */}
        <button
          type="button"
          onClick={requireSignIn}
          className="mt-3 min-h-[176px] w-full cursor-pointer rounded-[16px] border border-white/[0.06] bg-[#101112] p-6 text-left transition hover:bg-[#131415]"
        >
          <h2 className="font-display text-[24px] font-bold text-white">
            Create{' '}
            <span className="bg-[linear-gradient(90deg,#ff3bcd,#ff87e2)] bg-clip-text text-transparent">
              {studio.label}
            </span>
          </h2>
          <p className="mt-1 text-[13px] text-[#9ba1a6]">{studio.tagline}</p>
        </button>

        {/* samples */}
        <div className="mt-4 grid grid-cols-4 gap-3">
          {studio.samples.map((sample) => (
            <div key={sample.seed} className="group cursor-pointer">
              <div className="relative aspect-[4/5] overflow-hidden rounded-[12px] border border-white/[0.06] bg-[#101112]">
                <Image
                  src={studioImage(sample.seed, 480, 600)}
                  alt={sample.name}
                  fill
                  sizes="22vw"
                  unoptimized
                  className="object-cover transition group-hover:scale-105"
                />
                {studio.nameStyle === 'inside' && (
                  <span className="absolute inset-x-0 bottom-0 flex h-8 items-center justify-center bg-[#0c0d0d]/85 text-[12px] text-[#9ba1a6]">
                    {sample.name}
                  </span>
                )}
              </div>
              {studio.nameStyle === 'below' && (
                <div className="mt-1.5 text-[13px] font-semibold text-white">
                  {sample.name}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
