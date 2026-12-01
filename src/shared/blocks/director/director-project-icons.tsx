/** Director project-card icons. Built on lucide-react (ISC licence). */
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  CirclePlus,
  CircleX,
  Ellipsis,
  Pencil,
  Trash2,
  X,
} from 'lucide-react';

import { lucideIcon } from '@/shared/blocks/icons/lucide-icon';

export const IconAddFill = lucideIcon(CirclePlus, { stroke: 2.25 });
export const IconMore = lucideIcon(Ellipsis);
export const IconEdit = lucideIcon(Pencil);
export const IconTrash = lucideIcon(Trash2);
export const IconClose = lucideIcon(X);
export const IconCloseCircleFill = lucideIcon(CircleX, { stroke: 2.25 });
export const IconArrowLeftBold = lucideIcon(ChevronLeft, { stroke: 2.5 });
export const IconArrowRightBold = lucideIcon(ChevronRight, { stroke: 2.5 });
export const IconArrowLeft01Bold = lucideIcon(ArrowLeft, { stroke: 2.5 });
