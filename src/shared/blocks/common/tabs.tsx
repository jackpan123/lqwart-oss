'use client';

import { useState } from 'react';

import { useRouter } from '@/core/i18n/navigation';
import { TabsList, TabsTrigger, Tabs as UiTabs } from '@/shared/components/ui/tabs';
import { cn } from '@/shared/lib/utils';
import type { Tab } from '@/shared/types/blocks/common';

/**
 * Link tabs: choosing one navigates to its URL. When the server re-renders
 * with a different `is_active` tab, the selection follows without navigating.
 */
export function Tabs({ tabs, size }: { tabs: Tab[]; size?: 'sm' | 'md' | 'lg' }) {
  const router = useRouter();
  const active = tabs.find((tab) => tab.is_active)?.name ?? '';
  const [selected, setSelected] = useState(active);
  const [seenActive, setSeenActive] = useState(active);

  if (active !== seenActive) {
    setSeenActive(active);
    setSelected(active);
  }

  return (
    <div className="mb-6 overflow-x-auto">
      <UiTabs
        value={selected}
        onValueChange={(name) => {
          if (name === selected) return;
          setSelected(name);
          const url = tabs.find((tab) => tab.name === name)?.url;
          if (url) router.push(url);
        }}
      >
        <TabsList className={cn(size === 'sm' && 'h-8')}>
          {tabs.map((tab, i) => (
            <TabsTrigger key={tab.name ?? i} value={tab.name ?? ''}>
              {tab.title}
            </TabsTrigger>
          ))}
        </TabsList>
      </UiTabs>
    </div>
  );
}
