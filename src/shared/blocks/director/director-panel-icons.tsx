/** Director side-panel icons. Built on lucide-react (ISC licence). */
import {
  Captions,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  CirclePlus,
  Download,
  Ellipsis,
  ImageUp,
  Images,
  MicVocal,
  Minus,
  Music,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  Type,
  Upload,
  Video,
  ZoomIn,
} from 'lucide-react';

import { lucideIcon } from '@/shared/blocks/icons/lucide-icon';

export const IconMediaFill = lucideIcon(Images, { stroke: 2.25 });
export const IconMusicFill = lucideIcon(Music, { stroke: 2.25 });
export const IconVoiceoverFill = lucideIcon(MicVocal, { stroke: 2.25 });
export const IconCaptionFill = lucideIcon(Captions, { stroke: 2.25 });
export const IconArrowDownExtra = lucideIcon(ChevronDown);
export const IconTriangleDown = lucideIcon(ChevronDown, { stroke: 2.5 });
export const IconArrowDownBold = lucideIcon(ChevronDown, { stroke: 2.5 });
export const IconArrowRightBold = lucideIcon(ChevronRight, { stroke: 2.5 });
export const IconArrowLeftBold = lucideIcon(ChevronLeft, { stroke: 2.5 });
export const IconVideoFill = lucideIcon(Video, { fill: true, stroke: 1.5 });
export const IconMore = lucideIcon(Ellipsis);
export const IconEnhance1 = lucideIcon(Sparkles);
export const IconUploadArrowExtra = lucideIcon(Upload);
export const IconDownloadArrowBold = lucideIcon(Download, { stroke: 2.5 });
export const IconSearchZoomInBold = lucideIcon(ZoomIn, { stroke: 2.5 });
export const IconGalleryExportBold = lucideIcon(ImageUp, { stroke: 2.5 });
export const IconAddCircleBold = lucideIcon(CirclePlus, { stroke: 2.5 });
export const IconRefreshArrowBold = lucideIcon(RefreshCw, { stroke: 2.5 });
export const IconTrashBold = lucideIcon(Trash2, { stroke: 2.5 });
export const IconEditBold = lucideIcon(Pencil, { stroke: 2.5 });
export const IconText = lucideIcon(Type);
export const IconEdit = lucideIcon(Pencil);
export const IconAdd = lucideIcon(Plus);
export const IconAddExtra = lucideIcon(Plus, { stroke: 1.25 });
export const IconMinus = lucideIcon(Minus);
export const IconCheckFill = lucideIcon(CircleCheck, { stroke: 2.25 });
export const IconPlayFill = lucideIcon(Play, { fill: true, stroke: 1.5 });
export const IconPauseFill = lucideIcon(Pause, { fill: true, stroke: 1.5 });
export const IconAddBold = lucideIcon(Plus, { stroke: 2.5 });
