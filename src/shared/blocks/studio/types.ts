import type { LucideIcon } from 'lucide-react';

export type StudioQuickStart = {
  key: string;
  title: string;
  seed: string;
  badge?: 'new';
  pinned?: boolean;
};

export type StudioConfig = {
  key: 'world' | 'character';
  label: string;
  icon: LucideIcon;
  /** subtitle under the Create heading */
  tagline: string;
  quickStarts: StudioQuickStart[];
  /** 8 sample asset names */
  samples: Array<{ seed: string; name: string }>;
  /** where the sample name renders */
  nameStyle: 'below' | 'inside';
};
