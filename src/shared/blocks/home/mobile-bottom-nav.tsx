'use client';

import { useEffect, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';

import { Link, usePathname } from '@/core/i18n/navigation';
import {
  OaAiPlayVideoFill,
  OaAllToolsFill,
  OaAssetsFill,
  OaAudioFill,
  OaCharacterFill,
  OaDockChat,
  OaHomeFill,
  OaImageFill,
  OaVideoFill,
  OaWorldFill,
} from '@/shared/blocks/icons/oa';
import { useIsMobile } from '@/shared/hooks/use-mobile';
import { showcaseMediaUrl } from '@/shared/lib/demo-media';

const ITEMS = [
  {
    label: 'Home',
    href: '/suite/home',
    icon: OaHomeFill,
    paths: ['/suite/home', '/home'],
  },
  {
    label: 'Tools',
    href: '/suite/ai-tools',
    icon: OaAllToolsFill,
    paths: ['/suite/ai-tools'],
  },
  {
    label: 'Assets',
    href: '/suite/assets',
    icon: OaAssetsFill,
    paths: [
      '/suite/assets',
      '/suite/media',
      '/suite/director/projects',
      '/suite/characters-and-worlds',
      '/suite/brand-kit',
    ],
  },
];
const AGENTS = [
  {
    label: 'Chat Mode',
    description: 'Say what you want',
    href: '/suite/chat',
    icon: OaDockChat,
    iconClassName: '[&>g>path:last-child]:fill-[#ff82db]',
    badge: 'NEW',
  },
  {
    label: 'Director Mode',
    description: 'Full film / long video',
    href: '/suite/director',
    icon: OaAiPlayVideoFill,
    iconClassName: '[&>g>path:first-child]:fill-[#ff82db]',
  },
];
const TOOLS = [
  { label: 'Video', href: '/suite/animate-video', icon: OaVideoFill },
  { label: 'Image', href: '/suite/create-image', icon: OaImageFill },
  {
    label: 'Audio',
    href: '/suite/create-voice-over/eleven_multilingual_v2',
    icon: OaAudioFill,
  },
  { label: 'Character', href: '/suite/character', icon: OaCharacterFill },
  { label: 'World', href: '/suite/world', icon: OaWorldFill },
];

const GLASS_FILL =
  'linear-gradient(-45deg,rgba(214,225,255,.06) 0%,rgba(214,225,255,.12) 100%),linear-gradient(180deg,rgba(214,225,255,.04) 25%,rgba(214,225,255,.09) 100%)';
const GLASS_EDGE =
  'conic-gradient(from 0deg,rgba(217,237,254,.12) 0deg,transparent 30deg,transparent 90deg,rgba(217,237,254,.1) 96deg,rgba(217,237,254,.24) 110deg,rgba(217,237,254,.08) 124deg,transparent 136deg,transparent 150deg,rgba(217,237,254,.14) 158deg,rgba(217,237,254,.42) 180deg,rgba(217,237,254,.14) 202deg,transparent 220deg,transparent 285deg,rgba(217,237,254,.08) 290deg,rgba(217,237,254,.3) 325deg,rgba(217,237,254,.12) 360deg)';

/** Shared mobile navigation, . */
export function MobileBottomNav() {
  const pathname = usePathname();
  const mobile = useIsMobile();
  const [open, setOpen] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setOpen(false);
  }, [pathname, mobile]);

  const item = (entry: (typeof ITEMS)[number]) => {
    const active = entry.paths.some(
      (path) => pathname === path || pathname.startsWith(`${path}/`)
    );
    const Icon = entry.icon;
    return (
      <Link
        key={entry.label}
        href={entry.href}
        aria-current={active ? 'page' : undefined}
        className={`flex w-[50px] shrink-0 flex-col items-center gap-1 ${active ? 'text-[#ff24c5]' : 'text-[#b0b4ba]'}`}
      >
        <Icon size={24} />
        <span className="w-full text-center text-[11px] leading-4 font-medium tracking-[0.1px]">
          {entry.label}
        </span>
      </Link>
    );
  };

  return (
    <nav
      aria-label="Mobile navigation"
      data-console-covered
      className="relative z-20 -mt-5 h-[93px] shrink-0 pb-[env(safe-area-inset-bottom)] [font-family:ui-sans-serif,system-ui,sans-serif] md:hidden"
    >
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 flex h-full w-full items-stretch"
      >
        <div className="mt-5 flex flex-1 flex-col">
          <div className="h-px w-full bg-[#2e2e2e]" />
          <div className="h-full w-full bg-[#1b1d1f]" />
        </div>
        <div className="flex shrink-0 flex-col">
          <svg
            width="73"
            height="20"
            viewBox="0 0 73 20"
            fill="none"
            className="translate-y-px"
          >
            <path
              d="M0 20C9 20 15 1 36.5 1S64 20 73 20Z"
              fill="#1b1d1f"
            />
            <path
              d="M73 20C64 20 58 1 36.5 1S9 20 0 20"
              stroke="#2e2e2e"
            />
          </svg>
          <div className="flex-1 bg-[#1b1d1f]" />
        </div>
        <div className="mt-5 flex flex-1 flex-col">
          <div className="h-px w-full bg-[#2e2e2e]" />
          <div className="h-full w-full bg-[#1b1d1f]" />
        </div>
      </div>
      <div className="relative flex h-full items-start justify-between px-5 pt-[30px]">
        {ITEMS.slice(0, 2).map(item)}
        <div className="-mt-[23px] flex w-[50px] justify-center">
          <Dialog.Root open={open} onOpenChange={setOpen}>
            <Dialog.Trigger asChild>
              <button
                type="button"
                aria-label="Open create menu"
                className="relative flex flex-col items-center gap-[3px] rounded-full outline-hidden focus-visible:ring-2 focus-visible:ring-[#ff24c5]"
              >
                <img
                  src={showcaseMediaUrl('suite/presets/navigation/create-192-20261012.webp') ?? ''}
                  alt="Create"
                  width={48}
                  height={48}
                  loading="lazy"
                  decoding="async"
                  className="size-12"
                  style={{ color: 'transparent' }}
                />
                <span className="w-full text-center text-[11px] leading-4 font-medium tracking-[0.1px] text-[#b0b4ba]">
                  Create
                </span>
              </button>
            </Dialog.Trigger>
            <Dialog.Portal>
              <Dialog.Overlay className="data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed inset-0 z-50 bg-[rgba(9,9,10,0.7)] duration-150" />
              <Dialog.Content
                className="data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:slide-out-to-bottom data-[state=open]:slide-in-from-bottom fixed inset-x-0 bottom-0 z-50 flex h-[440px] max-h-[90vh] flex-col rounded-t-[24px] bg-[#1b1d1f] [font-family:ui-sans-serif,system-ui,sans-serif] shadow-[inset_0px_1px_0px_0px_rgba(217,237,254,0.15)] outline-none data-[state=closed]:[animation-duration:240ms] data-[state=closed]:[animation-timing-function:cubic-bezier(0.4,0,1,1)] data-[state=open]:[animation-duration:280ms] data-[state=open]:[animation-timing-function:cubic-bezier(0.16,1,0.3,1)] motion-reduce:animate-none"
                ref={dialogRef}
                onOpenAutoFocus={(event) => {
                  event.preventDefault();
                  dialogRef.current?.focus();
                }}
              >
                <Dialog.Title className="sr-only">Create</Dialog.Title>
                <Dialog.Description className="sr-only">
                  Create
                </Dialog.Description>
                <div className="flex-1 overflow-y-auto overscroll-contain pb-[env(safe-area-inset-bottom)]">
                  <div className="flex h-full flex-col overflow-hidden pt-5">
                    <h2 className="font-display mb-3 px-5 text-[16px] leading-[22px] font-bold tracking-[-0.12px] text-white">
                      Agents
                    </h2>
                    <div className="grid grid-cols-2 gap-1.5 px-3">
                      {AGENTS.map(({ icon: Icon, ...agent }) => (
                        <Dialog.Close key={agent.href} asChild>
                          <Link
                            href={agent.href}
                            className="relative flex h-28 min-w-0 flex-col items-center justify-center gap-2 overflow-hidden rounded-[20px] p-1.5 shadow-[inset_0px_1px_0px_0px_rgba(217,237,254,0.15)] outline-hidden focus-visible:ring-2 focus-visible:ring-[#ff24c5] focus-visible:ring-inset"
                            style={{
                              backgroundImage:
                                'linear-gradient(in oklab,rgba(216,244,246,.04),rgba(221,234,248,.08))',
                            }}
                          >
                            <span className="relative flex size-[26px] items-center justify-center text-white">
                              <Icon size={26} className={agent.iconClassName} />
                            </span>
                            <span className="flex w-full flex-col items-center justify-center whitespace-nowrap">
                              <span className="max-w-full truncate text-[13px] leading-5 font-medium text-white">
                                {agent.label}
                              </span>
                              <span className="max-w-full truncate text-[12px] leading-4 text-[#696e77]">
                                {agent.description}
                              </span>
                            </span>
                            {agent.badge && (
                              <span className="absolute top-2 right-2 flex h-4 items-center justify-center rounded-lg bg-[#bfff40] px-[5px] pt-px text-[9px] leading-none font-bold text-black shadow-[inset_0px_1px_0px_0px_rgba(255,255,255,0.2)]">
                                {agent.badge}
                              </span>
                            )}
                          </Link>
                        </Dialog.Close>
                      ))}
                    </div>
                    <h2 className="font-display mt-4 px-5 text-[16px] leading-[22px] font-bold tracking-[-0.12px] text-white">
                      Tools
                    </h2>
                    <div className="grid grid-cols-3 px-2.5">
                      {TOOLS.map(({ icon: Icon, ...tool }) => (
                        <Dialog.Close key={tool.href} asChild>
                          <Link
                            href={tool.href}
                            className="relative flex h-28 min-w-0 flex-col items-center justify-center gap-1.5 rounded-xl px-5 py-4 text-[#edeef0] outline-hidden focus-visible:ring-2 focus-visible:ring-[#ff24c5] focus-visible:ring-inset"
                          >
                            <span className="relative isolate size-[54px] shrink-0">
                              <span
                                className="relative z-1 flex size-[54px] items-center justify-center rounded-full p-2"
                                style={{ backgroundImage: GLASS_FILL }}
                              >
                                <span
                                  aria-hidden
                                  className="pointer-events-none absolute inset-0 rounded-full p-px"
                                  style={{
                                    backgroundImage: GLASS_EDGE,
                                    maskImage:
                                      'linear-gradient(#fff 0 0),linear-gradient(#fff 0 0)',
                                    maskClip: 'content-box,border-box',
                                    maskComposite: 'exclude',
                                  }}
                                />
                                <Icon size={24} className="relative z-1" />
                              </span>
                              <span
                                aria-hidden
                                className="pointer-events-none absolute bottom-1 left-1/2 z-0 block h-0 w-3 -translate-x-1/2 rounded-full shadow-[0_4px_8px_2px_rgba(255,255,255,0.28)]"
                              />
                            </span>
                            <span className="relative z-1 max-w-full truncate text-[13px] leading-5">
                              {tool.label}
                            </span>
                          </Link>
                        </Dialog.Close>
                      ))}
                    </div>
                  </div>
                </div>
              </Dialog.Content>
            </Dialog.Portal>
          </Dialog.Root>
        </div>
        {ITEMS.slice(2).map(item)}
      </div>
    </nav>
  );
}
