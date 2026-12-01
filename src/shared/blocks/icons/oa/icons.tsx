/**
 * The app's icon set, built on lucide-react (ISC licence).
 *
 * Components keep the `Oa*` names used across the codebase. "Fill" variants use
 * a filled glyph where the shape reads well filled, and a heavier stroke where
 * filling would hide interior detail. Colour follows `currentColor`.
 */
import { useId } from 'react';
import {
  AudioLines,
  AudioWaveform,
  BookOpen,
  Box,
  Brush,
  Camera,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  CircleChevronRight,
  CircleHelp,
  CirclePlay,
  CirclePlus,
  Clapperboard,
  Download,
  Earth,
  Ellipsis,
  Film,
  Folder,
  FolderInput,
  FolderKanban,
  GalleryVerticalEnd,
  Gem,
  Gift,
  GraduationCap,
  Hexagon,
  House,
  Image,
  ImagePlus,
  Images,
  Info,
  LayoutGrid,
  LayoutTemplate,
  Library,
  Lightbulb,
  ListChecks,
  ListFilter,
  MessagesSquare,
  Mountain,
  Newspaper,
  Paintbrush,
  Palette,
  PanelLeft,
  Pause,
  PencilRuler,
  PersonStanding,
  Pin,
  PinOff,
  Play,
  Plus,
  Ratio,
  RefreshCcw,
  RefreshCw,
  ScanFace,
  Search,
  Settings,
  Shapes,
  ShieldCheck,
  Smile,
  Sparkles,
  Speech,
  SquarePlay,
  Star,
  Tag,
  Terminal,
  Trash2,
  Type,
  UsersRound,
  Video,
  Volume2,
  WandSparkles,
  X,
  type LucideIcon,
} from 'lucide-react';

import type { OaIconProps } from './base';

type Variant = { fill?: boolean; stroke?: number; size?: number };

function make(Icon: LucideIcon, variant: Variant = {}) {
  function OaIcon({ size = variant.size ?? 16, className }: OaIconProps) {
    return (
      <Icon
        size={size}
        className={className}
        strokeWidth={variant.stroke ?? 1.75}
        fill={variant.fill ? 'currentColor' : 'none'}
        aria-hidden
      />
    );
  }
  OaIcon.displayName = `Oa(${Icon.displayName ?? 'Icon'})`;
  return OaIcon;
}

const FILL: Variant = { fill: true, stroke: 1.5 };
const BOLD: Variant = { stroke: 2.5 };
const HEAVY: Variant = { stroke: 2.25 };

/* Agents / dock */
export const OaDesignTools = make(PencilRuler);
export const OaDockChat = make(MessagesSquare);
export const OaAiPlayVideoFill = make(SquarePlay, HEAVY);

/* AI helpers */
export const OaAiImage = make(ImagePlus);
export const OaAiTextBold = make(Type, BOLD);
export const OaTutorialPlay = make(CirclePlay);

/* Brand kit */
export const OaKitInfo = make(Info);
export const OaKitMore = make(Ellipsis);
export const OaKitPlusBold = make(Plus, BOLD);
export const OaKitPlus = make(Plus);
export const OaKitLogo = make(Hexagon, { size: 20 });
export const OaKitColorPalette = make(Palette, { size: 20 });
export const OaKitTypography = make(Type, { size: 20 });
export const OaKitGallery = make(Images, { size: 20 });
export const OaKitStyle = make(Brush, { size: 20 });
export const OaKitRules = make(ListChecks, { size: 20 });

/** Round slot backplate with a notch at the lower right for a corner badge. */
export function OaKitSlotBackplate({ className }: { className?: string }) {
  const maskId = useId();
  return (
    <svg viewBox="0 0 44 44" fill="none" className={className} aria-hidden>
      <defs>
        <mask id={maskId}>
          <rect width="44" height="44" fill="white" />
          <circle cx="37" cy="37" r="9" fill="black" />
        </mask>
      </defs>
      <circle
        cx="22"
        cy="22"
        r="21.6"
        fill="rgba(214,225,255,0.12)"
        stroke="rgba(211,237,248,0.11)"
        strokeWidth="0.667"
        mask={`url(#${maskId})`}
      />
    </svg>
  );
}

/* Characters & worlds */
export const OaObjectsFill = make(Box, FILL);
export const OaBackgroundsFill = make(Mountain, FILL);
export const OaStylesFill = make(Paintbrush, HEAVY);
export const OaPlusCircleFill = make(CirclePlus, HEAVY);
export const OaChevronCircleRightFill = make(CircleChevronRight, HEAVY);
export const OaTrash = make(Trash2);
export const OaGearOutline = make(Settings);
export const OaInfoCircle = make(Info);
export const OaCharacterVideo = make(Film);
export const OaTalkingVideo = make(Speech);
export const OaMotionSync = make(PersonStanding);
export const OaRecreate = make(RefreshCcw);
export const OaWorldCam = make(Camera);
export const OaCastInScene = make(UsersRound);

/* Media transport */
export const OaPlayFill = make(Play, FILL);
export const OaPauseFill = make(Pause, FILL);

/* Library */
export const OaGrid = make(LayoutGrid);
export const OaLabel = make(Tag);
export const OaFolder = make(Folder);
export const OaTemplate = make(LayoutTemplate);
export const OaScale = make(Ratio);
export const OaTypeImage = make(Image);
export const OaTypeVideo = make(Video);
export const OaTypeAudio = make(AudioLines);
export const OaShapes = make(Shapes);
export const OaStar = make(Star);
export const OaFilter = make(ListFilter);
export const OaSearch = make(Search);
export const OaRefresh = make(RefreshCw);
export const OaSound = make(Volume2);
export const OaClose = make(X);
export const OaCloseBold = make(X, BOLD);
export const OaDownload = make(Download);
export const OaShield = make(ShieldCheck);
export const OaMore = make(Ellipsis);
export const OaMoveToFolder = make(FolderInput);
export const OaFolderFill = make(Folder, FILL);

/* Model selector */
export const OaGalleryBold = make(Images, HEAVY);
export const OaVoiceSquareBold = make(AudioWaveform, HEAVY);
export const OaVideoBold = make(Video, HEAVY);
export const OaAotoBold = make(Sparkles, HEAVY);

/* Sidebar (filled / active state) */
export const OaHomeFill = make(House, FILL);
export const OaDirectorFill = make(Clapperboard, HEAVY);
export const OaVideoFill = make(Video, FILL);
export const OaImageFill = make(Image, HEAVY);
export const OaImageOutline = make(Image);
export const OaWorldFill = make(Earth, HEAVY);
export const OaCharacterFill = make(Smile, HEAVY);
export const OaAudioFill = make(AudioLines, HEAVY);
export const OaDirectorProjectsFill = make(FolderKanban, HEAVY);
export const OaBrandKitFill = make(Palette, HEAVY);
export const OaMediaFill = make(GalleryVerticalEnd, HEAVY);
export const OaTemplatesFill = make(LayoutTemplate, HEAVY);
export const OaTutorialsFill = make(GraduationCap, HEAVY);
export const OaAllToolsFill = make(LayoutGrid, HEAVY);
export const OaAssetsFill = make(Library, HEAVY);
export const OaAssetsIcon = make(Library);
export const OaInspireBold = make(Lightbulb, HEAVY);
export const OaInspireFill = make(Lightbulb, FILL);
export const OaCreateVariant = make(WandSparkles);
export const OaSparkles = make(Sparkles);

/* Sidebar (default state) */
export const OaSidebarToggle = make(PanelLeft);
export const OaChevronRight = make(ChevronRight);
export const OaChevronRightThin = make(ChevronRight, { stroke: 1.25 });
export const OaChevronUp = make(ChevronUp);
export const OaChevronDown = make(ChevronDown);
export const OaHome = make(House);
export const OaDirector = make(Clapperboard);
export const OaVideo = make(Video);
export const OaImage = make(Image);
export const OaWorld = make(Earth);
export const OaCharacter = make(Smile);
export const OaAudio = make(AudioLines);
export const OaMcp = make(Terminal);
export const OaDirectorProjects = make(FolderKanban);
export const OaBrandKit = make(Palette);
export const OaMedia = make(GalleryVerticalEnd);
export const OaTemplates = make(LayoutTemplate);
export const OaTutorials = make(GraduationCap);
export const OaBlog = make(Newspaper);
export const OaAllTools = make(LayoutGrid);

/* Suite dock */
export const OaBookOpen = make(BookOpen);
export const OaPin = make(Pin);
export const OaUnpin = make(PinOff);
export const OaDockVideo = make(Video);
export const OaDockImage = make(Image);
export const OaDockCharacter = make(Smile);
export const OaFace = make(ScanFace);
export const OaDockWorld = make(Earth);
export const OaDockAudio = make(AudioLines);

/* Top bar */
export const OaChevronDownBold = make(ChevronDown, BOLD);
export const OaHelp = make(CircleHelp);
export const OaGift = make(Gift);
export const OaCreditsGem = make(Gem);
export const OaCreditsInfo = make(Info);
