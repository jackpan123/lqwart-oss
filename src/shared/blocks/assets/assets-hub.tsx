'use client';

import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import * as Tabs from '@radix-ui/react-tabs';

import { useRouter } from '@/core/i18n/navigation';
import { CharactersWorlds } from '@/shared/blocks/characters-worlds/characters-worlds';
import { DirectorProjectsPage } from '@/shared/blocks/director/director-projects-page';

import { BrandKit } from './brand-kit';
import { MediaLibrary } from './media-library';

const SECTIONS = [
  { key: 'media', label: 'Media' },
  { key: 'director-projects', label: 'Director Projects' },
  { key: 'characters-and-worlds', label: 'Characters & Worlds' },
  { key: 'brand-kit', label: 'Brand Kit' },
] as const;

/** * the same data, pagination and actions as its standalone asset page. */
export function AssetsHub() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [mobile, setMobile] = useState<boolean | null>(null);
  const tab = SECTIONS.some(
    (section) => section.key === searchParams.get('tab')
  )
    ? searchParams.get('tab')!
    : 'media';

  useEffect(() => {
    const query = window.matchMedia('(max-width: 767px)');
    const update = () => setMobile(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    // The reference redirects this entry to Characters & Worlds at >=768px,
    // including when a Brand Kit tab query is present. Wait for the viewport
    // check so mobile hydration cannot accidentally take the desktop branch.
    if (mobile === false) router.replace('/suite/characters-and-worlds');
  }, [mobile, router]);

  const selectTab = (value: string) => {
    const url = new URL(window.location.href);
    if (value === 'media') url.searchParams.delete('tab');
    else url.searchParams.set('tab', value);
    // Replace, rather than push: Back leaves the hub, not each visited tab.
    // Next's history integration updates useSearchParams without remounting
    // the shell or navigating the server for a purely client-side filter.
    window.history.replaceState(
      null,
      '',
      `${url.pathname}${url.search}${url.hash}`
    );
  };

  if (mobile !== true) return null;

  return (
    <Tabs.Root
      value={tab}
      onValueChange={selectTab}
      className="flex h-full min-h-0 w-full flex-col overflow-hidden [font-family:ui-sans-serif,system-ui,sans-serif]"
    >
      <Tabs.List className="scrollbar-hide flex h-10 shrink-0 items-center gap-3 overflow-x-auto px-4 pb-2.5">
        {SECTIONS.map((section) => (
          <Tabs.Trigger
            key={section.key}
            value={section.key}
            className="flex h-full min-w-10 shrink-0 items-center justify-center px-0 text-sm leading-5 font-medium whitespace-nowrap text-[#b0b4ba] opacity-50 transition-colors data-[state=active]:border-b-2 data-[state=active]:border-[rgba(255,36,197,0.98)] data-[state=active]:text-base data-[state=active]:leading-6 data-[state=active]:font-semibold data-[state=active]:text-[#fb23c2] data-[state=active]:opacity-100"
          >
            {section.label}
          </Tabs.Trigger>
        ))}
      </Tabs.List>
      <Tabs.Content
        value="media"
        className="@container/assets min-h-0 flex-1 overflow-hidden"
      >
        <MediaLibrary />
      </Tabs.Content>
      <Tabs.Content
        value="director-projects"
        className="min-h-0 flex-1 overflow-hidden"
      >
        <div className="flex h-full w-full flex-col overflow-y-auto bg-[#090a0a]">
          <DirectorProjectsPage embedded />
        </div>
      </Tabs.Content>
      <Tabs.Content
        value="characters-and-worlds"
        className="min-h-0 flex-1 overflow-hidden"
      >
        <CharactersWorlds />
      </Tabs.Content>
      <Tabs.Content
        value="brand-kit"
        className="min-h-0 flex-1 overflow-hidden"
      >
        <BrandKit />
      </Tabs.Content>
    </Tabs.Root>
  );
}
