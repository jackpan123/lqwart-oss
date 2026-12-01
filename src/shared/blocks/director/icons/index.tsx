/** Director composer icons. Built on lucide-react (ISC licence). */
import {
  ArrowUp,
  ArrowUpRight,
  Bell,
  ChevronDown,
  FastForward,
  MessagesSquare,
  Mic,
  Plus,
  RotateCcw,
  Upload,
} from 'lucide-react';

import { lucideIcon } from '@/shared/blocks/icons/lucide-icon';

export const IconAddBold = lucideIcon(Plus, { stroke: 2.5 });
export const IconArrowDownBold = lucideIcon(ChevronDown, { stroke: 2.5 });
export const IconArrowUpwardAlt = lucideIcon(ArrowUp);
export const IconMicBold = lucideIcon(Mic, { stroke: 2.5 });
export const IconArrowDiagonalExtra = lucideIcon(ArrowUpRight);
export const IconRotateLeftBold = lucideIcon(RotateCcw, { stroke: 2.5 });
export const IconUploadArrowBold = lucideIcon(Upload, { stroke: 2.5 });
export const IconMessages2 = lucideIcon(MessagesSquare);
export const IconAutoRun = lucideIcon(FastForward);
export const IconNotificationFill = lucideIcon(Bell, { fill: true, stroke: 1.5 });
