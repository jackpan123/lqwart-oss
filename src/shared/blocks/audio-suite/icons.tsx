/** Audio suite icons. Built on lucide-react (ISC licence). */
import {
  AudioLines,
  AudioWaveform,
  ChevronLeft,
  ChevronRight,
  CircleChevronRight,
  CircleHelp,
  CirclePlus,
  FileText,
  History,
  Info,
  MicVocal,
  Pause,
  Play,
  Upload,
} from 'lucide-react';

import { lucideIcon, MonogramBadge } from '@/shared/blocks/icons/lucide-icon';

export const AudioBarsIcon = lucideIcon(AudioLines, { size: 20 });
export const CreateVoiceIcon = lucideIcon(MicVocal, { size: 40 });
export const PlusCircleIcon = lucideIcon(CirclePlus, { size: 16 });
export const ChevronCircleRightIcon = lucideIcon(CircleChevronRight, { size: 16 });
export const ChevronLeftIcon = lucideIcon(ChevronLeft, { size: 20 });
export const ChevronRightIcon = lucideIcon(ChevronRight, { size: 16 });
export const InfoCircleIcon = lucideIcon(Info, { size: 16 });
export const TemplateDocIcon = lucideIcon(FileText, { size: 14 });
export const AiVoiceNoteIcon = lucideIcon(AudioWaveform, { size: 14 });
export const QuestionMarkIcon = lucideIcon(CircleHelp, { size: 16 });
export const UploadArrowIcon = lucideIcon(Upload, { size: 16 });
export const ReverseTimeArrowIcon = lucideIcon(History, { size: 16 });
export const PlayFillIcon = lucideIcon(Play, { size: 16, fill: true, stroke: 1.5 });
export const PauseFillIcon = lucideIcon(Pause, { size: 16, fill: true, stroke: 1.5 });

/** Provider badges (monograms, no third-party logo artwork). */
export function ElevenLabsMarkIcon({ size = 24, className }: { size?: number; className?: string }) {
  return <MonogramBadge text="11" color="#30353a" size={size} className={className} />;
}

export function MinimaxHailuoIcon({ size = 24, className }: { size?: number; className?: string }) {
  return <MonogramBadge text="M" color="#e8504a" size={size} className={className} />;
}

export { OaDockAudio as AudioWaveIcon } from '@/shared/blocks/icons/oa';
