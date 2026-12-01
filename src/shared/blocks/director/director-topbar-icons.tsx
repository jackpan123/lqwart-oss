/** Director top-bar and stage icons. Built on lucide-react (ISC licence). */
import {
  ChevronDown,
  ChevronUp,
  CircleHelp,
  CircleX,
  Clapperboard,
  GanttChart,
  LayoutPanelTop,
  Maximize,
  Minimize,
  Pause,
  Play,
  RectangleHorizontal,
  RectangleVertical,
  Redo2,
  Share,
  Square,
  Undo2,
} from 'lucide-react';

import { lucideIcon } from '@/shared/blocks/icons/lucide-icon';

export const IconShot = lucideIcon(Clapperboard);
export const IconStoryboard = lucideIcon(LayoutPanelTop);
export const IconTimeline = lucideIcon(GanttChart);
export const IconQuestionMarkBold = lucideIcon(CircleHelp, { stroke: 2.5 });
export const IconUndoArrowBold = lucideIcon(Undo2, { stroke: 2.5 });
export const IconRedoArrowBold = lucideIcon(Redo2, { stroke: 2.5 });
export const IconPlayBold = lucideIcon(Play, { fill: true, stroke: 2 });
export const IconExportArrow01Bold = lucideIcon(Share, { stroke: 2.5 });
export const Icon169Bold = lucideIcon(RectangleHorizontal, { stroke: 2.5 });
export const Icon916Bold = lucideIcon(RectangleVertical, { stroke: 2.5 });
export const Icon11Bold = lucideIcon(Square, { stroke: 2.5 });
export const IconArrowDownExtra = lucideIcon(ChevronDown);
export const IconArrowUpExtra = lucideIcon(ChevronUp);
export const IconStagePlay = lucideIcon(Play, { fill: true, stroke: 1.5 });
export const IconStagePause = lucideIcon(Pause, { fill: true, stroke: 1.5 });
export const IconFullscreen = lucideIcon(Maximize);
export const IconFullscreenExit = lucideIcon(Minimize);
export const IconCloseCircleFill = lucideIcon(CircleX, { stroke: 2.25 });
