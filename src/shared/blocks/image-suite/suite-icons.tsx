/** Image suite icons. Built on lucide-react (ISC licence). */
import {
  ArrowLeft,
  History,
  Images,
  Info,
  Maximize2,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  Scan,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  WandSparkles,
  ZoomIn,
} from 'lucide-react';

import { lucideIcon } from '@/shared/blocks/icons/lucide-icon';

export const GalleryIcon = lucideIcon(Images);
export const AddIcon = lucideIcon(Plus);
export const MinusIcon = lucideIcon(Minus);
export const EnhanceIcon = lucideIcon(Sparkles);
export const SearchZoomInIcon = lucideIcon(ZoomIn);
export const RefreshArrowIcon = lucideIcon(RefreshCw);
export const TrashIcon = lucideIcon(Trash2);
export const MaximizeIcon = lucideIcon(Maximize2);
export const ScanFrameIcon = lucideIcon(Scan);
export const MagicPenIcon = lucideIcon(WandSparkles);
export const TrashBoldIcon = lucideIcon(Trash2, { stroke: 2.5 });
export const SettingSlidersIcon = lucideIcon(SlidersHorizontal);
export const InfoCircleIcon = lucideIcon(Info, { size: 16 });
export const ArrowLeftIcon = lucideIcon(ArrowLeft);
export const InfoCircleBoldIcon = lucideIcon(Info, { stroke: 2.5 });
export const UploadArrowIcon = lucideIcon(Upload);
export const ReverseTimeArrowIcon = lucideIcon(History);
export const RotateLeftIcon = lucideIcon(RotateCcw);

/**
 * Aspect-ratio glyph: a rounded rectangle with the requested proportions,
 * fitted into a 24x24 box. Unknown ratios fall back to a square.
 */
export function AspectGlyph({ ratio, className }: { ratio: string; className?: string }) {
  const [w, h] = ratio.split(':').map(Number);
  const valid = Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0;
  const aspect = valid ? w / h : 1;
  const max = 18;
  const width = aspect >= 1 ? max : Math.max(6, max * aspect);
  const height = aspect >= 1 ? Math.max(6, max / aspect) : max;
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" className={className} aria-hidden>
      <rect
        x={(24 - width) / 2}
        y={(24 - height) / 2}
        width={width}
        height={height}
        rx={2.5}
        stroke="currentColor"
        strokeWidth={1.5}
      />
    </svg>
  );
}
