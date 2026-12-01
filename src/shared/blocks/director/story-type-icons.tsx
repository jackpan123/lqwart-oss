/** Director story-type icons. Built on lucide-react (ISC licence). */
import type { ReactElement } from 'react';
import {
  ArrowUpRight,
  BadgePercent,
  ChevronLeft,
  ChevronRight,
  Copy,
  Megaphone,
  Music2,
  Presentation,
  Scissors,
  Smartphone,
  Sparkles,
  SquarePlay,
  Tv,
} from 'lucide-react';

import { lucideIcon } from '@/shared/blocks/icons/lucide-icon';

export interface StoryTypeIconProps {
  className?: string;
}

export type StoryTypeIcon = (props: StoryTypeIconProps) => ReactElement;

export const IconVideoPlayFill = lucideIcon(SquarePlay, { stroke: 2.25 });
export const IconMusic2Fill = lucideIcon(Music2, { stroke: 2.25 });
export const IconIconsaxNailPolish = lucideIcon(Sparkles);
export const IconVideoClone = lucideIcon(Copy);
export const IconIconsaxAiUgcAds = lucideIcon(Smartphone);
export const IconIconsaxSpeaker = lucideIcon(Megaphone);
export const IconIconsaxAiTv = lucideIcon(Tv);
export const IconIconsaxAd = lucideIcon(BadgePercent);
export const IconIconsaxTeacher = lucideIcon(Presentation);
export const IconIconsaxAiCutScissors = lucideIcon(Scissors);
export const IconArrowOutwardBold = lucideIcon(ArrowUpRight, { stroke: 2.5 });
export const IconArrowLeftBold = lucideIcon(ChevronLeft, { stroke: 2.5 });
export const IconArrowRightBold = lucideIcon(ChevronRight, { stroke: 2.5 });
