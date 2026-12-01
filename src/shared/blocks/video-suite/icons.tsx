/** Video suite icons. Built on lucide-react (ISC licence). */
import {
  ArrowLeft,
  AudioLines,
  Box,
  Maximize2,
  MessageSquare,
  Move3d,
  Palette,
  Scan,
  SlidersHorizontal,
  Smile,
  Sparkles,
  SquareArrowOutUpRight,
  SquarePlay,
  Trash2,
  Video,
  Volume2,
  WandSparkles,
} from 'lucide-react';

import { lucideIcon } from '@/shared/blocks/icons/lucide-icon';

export const CameraMovementIcon = lucideIcon(Move3d, { size: 16 });
export const ScanFrameIcon = lucideIcon(Scan, { size: 16 });
export const AudioLevelsIcon = lucideIcon(AudioLines, { size: 20 });
export const RgbModeIcon = lucideIcon(Palette, { size: 20 });
export const OutputSettingIcon = lucideIcon(SlidersHorizontal, { size: 20 });
export const VolumeHighIcon = lucideIcon(Volume2, { size: 20 });
export const VideoCameraIcon = lucideIcon(Video, { size: 20 });
export const CubeIcon = lucideIcon(Box, { size: 20 });
export const CardArrowIcon = lucideIcon(SquareArrowOutUpRight, { size: 17 });
export const MagicpenIcon = lucideIcon(WandSparkles, { size: 16 });
export const VideoPlayIcon = lucideIcon(SquarePlay, { size: 20 });
export const MagicStarIcon = lucideIcon(Sparkles, { size: 20 });
export const ArrowLeftIcon = lucideIcon(ArrowLeft, { size: 20 });
export const MaximizeIcon = lucideIcon(Maximize2, { size: 16 });
export const TrashBoldIcon = lucideIcon(Trash2, { size: 16, stroke: 2.5 });
export const MessageIcon = lucideIcon(MessageSquare, { size: 16 });
export const LipsIcon = lucideIcon(Smile, { size: 20 });
