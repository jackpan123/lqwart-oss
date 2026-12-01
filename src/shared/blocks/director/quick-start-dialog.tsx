'use client';

import {
  ArrowLeftRight,
  ArrowRight,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Drama,
  FileText,
  FlaskConical,
  Gem,
  Gift,
  Heart,
  HeartHandshake,
  History,
  Laugh,
  Mic,
  Paintbrush,
  Palette,
  Pause,
  Pencil,
  Play,
  Plus,
  ScanFace,
  Skull,
  Smile,
  Sparkles,
  Upload,
  UserRoundSearch,
  Video,
  Volume2,
  VolumeX,
  WandSparkles,
  X,
  type LucideIcon,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { useRouter } from 'next/navigation';
import * as Dialog from '@radix-ui/react-dialog';

import { assetUrl } from '@/shared/blocks/image-suite/asset-url';
import { useAppContext } from '@/shared/contexts/app';
import type { CreativeEntity } from '@/shared/contracts/creative-entities';
import {
  DIRECTOR_SCRIPT_TEXT_MIN,
  type ScriptParseOutput,
} from '@/shared/contracts/director-script';
import { cn } from '@/shared/lib/utils';

import {
  buildSeriesPayload,
  isFieldOptional,
  QUICK_START_CHARACTER_GLYPH_KEY,
  QUICK_START_REFERENCE_GLYPH_KEY,
  QUICK_START_REFERENCE_MAX,
  QUICK_START_REFERENCE_SUBTITLE,
  type BriefContext,
  type CharacterPick,
  type HeadlineSegment,
  type QuickStartField,
  type QuickStartIconName,
  type QuickStartMediaType,
  type QuickStartSlide,
  type QuickStartSpec,
  type QuickStartVariant,
  type UploadedRef,
} from './quick-start-config';
import {
  clearQuickStartDraft,
  saveQuickStartDraft,
  type QuickStartDraft,
} from './quick-start-draft';
import {
  QUICK_START_EXPOSE_SOURCE,
  type QuickStartSource,
} from './quick-start-source';
import { ScriptEpisodePlanEditor } from './script-episode-plan-editor';

export const DIRECTOR_MIN_ENTRY_BALANCE_CREDITS = 100;

const ACCEPT: Record<QuickStartMediaType, string> = {
  image: 'image/*',
  video: 'video/*',
  audio: 'audio/mpeg,audio/wav,audio/mp4,audio/x-m4a',
};

/* ------------------------------------------------------------------ */
/* getComputedStyle 双验)。本仓没有这套令牌,一律写死值。               */
/* ------------------------------------------------------------------ */

/** `bg-background-neutral-soft` / `bg-background-neutral-ghost-hover`。 */
const NEUTRAL_SOFT = 'bg-[#ddeaf814]';
/** `bg-background-container-overlay-base`(右栏底与遮罩渐变的落点)。 */
const OVERLAY_BASE = '#1b1d1f';
const PANEL_GRADIENT =
  'bg-gradient-to-b from-[25%] from-[rgba(214,225,255,0.04)] to-[rgba(214,225,255,0.08)]';
/** `shadow-[inset_0px_1px_0px_0px_rgba(221,234,248,0.08)]`。 */
const PANEL_INSET = 'shadow-[inset_0px_1px_0px_0px_rgba(221,234,248,0.08)]';

/* ------------------------------------------------------------------ */
/* Icons (lucide-react)                                               */
/* ------------------------------------------------------------------ */

/** Icon names used only by the dialog's own controls (not by the config table). */
type UiIconName =
  | 'AddBold'
  | 'ArrowLeftBold'
  | 'ArrowRight01Bold'
  | 'ArrowRightBold'
  | 'CheckBold'
  | 'Close'
  | 'PauseFill'
  | 'PlayFill'
  | 'VolumeHighFill'
  | 'VolumeSlashFill';

const QUICK_START_ICONS: Record<
  QuickStartIconName | UiIconName,
  { icon: LucideIcon; fill?: boolean; stroke?: number }
> = {
  AiTextGeneration: { icon: FileText },
  AotoBold: { icon: Sparkles, stroke: 2.25 },
  BookOpenBold: { icon: BookOpen, stroke: 2.25 },
  ColorSwatch: { icon: Palette },
  EditBold: { icon: Pencil, stroke: 2.25 },
  FaceBold: { icon: ScanFace, stroke: 2.25 },
  Generate: { icon: WandSparkles },
  Gift: { icon: Gift },
  HeartBold: { icon: Heart, stroke: 2.25 },
  HumanScanBold: { icon: UserRoundSearch, stroke: 2.25 },
  IconsaxAiFlask: { icon: FlaskConical },
  IconsaxAiMagicHat: { icon: WandSparkles },
  IconsaxAiPaintBrush: { icon: Paintbrush },
  IconsaxComedyMask: { icon: Drama },
  IconsaxDiamonds: { icon: Gem },
  IconsaxFilmingCamera: { icon: Video },
  IconsaxJoker: { icon: Laugh },
  IconsaxLovely: { icon: HeartHandshake },
  IconsaxMoustacheCircle: { icon: Smile },
  IconsaxSkull2: { icon: Skull },
  Microphone: { icon: Mic },
  ReverseTimeArrowBold: { icon: History, stroke: 2.25 },
  Sparkles: { icon: Sparkles },
  TransferBold: { icon: ArrowLeftRight, stroke: 2.25 },
  UploadArrowBold: { icon: Upload, stroke: 2.25 },
  VideoBold: { icon: Video, stroke: 2.25 },
  AddBold: { icon: Plus, stroke: 2.5 },
  ArrowLeftBold: { icon: ChevronLeft, stroke: 2.5 },
  ArrowRight01Bold: { icon: ArrowRight, stroke: 2.25 },
  ArrowRightBold: { icon: ChevronRight, stroke: 2.5 },
  CheckBold: { icon: Check, stroke: 2.5 },
  Close: { icon: X },
  PauseFill: { icon: Pause, fill: true },
  PlayFill: { icon: Play, fill: true },
  VolumeHighFill: { icon: Volume2, stroke: 2.25 },
  VolumeSlashFill: { icon: VolumeX, stroke: 2.25 },
};

function QsIcon({
  name,
  className,
}: {
  name: QuickStartIconName | UiIconName;
  className?: string;
}) {
  const { icon: Glyph, fill, stroke } = QUICK_START_ICONS[name];
  return (
    <Glyph
      size={24}
      strokeWidth={stroke ?? 1.75}
      fill={fill ? 'currentColor' : 'none'}
      aria-hidden="true"
      data-icon={name}
      className={className}
    />
  );
}

/* ------------------------------------------------------------------ */
/* 38px 玻璃圆钮(轮播的上/下、左/右、以及形态切换的 Previous/Next style)*/
/* ------------------------------------------------------------------ */

const GLASS_IDLE =
  'linear-gradient(135deg, rgba(255, 255, 255, 0.95) 0%, rgba(255, 255, 255, 0.42) 24%, rgba(255, 255, 255, 0) 48%), linear-gradient(315deg, rgba(255, 255, 255, 0.55) 0%, rgba(255, 255, 255, 0.22) 22%, rgba(255, 255, 255, 0) 50%)';
const GLASS_HOVER =
  'linear-gradient(135deg, rgb(255, 255, 255) 0%, rgba(255, 255, 255, 0.55) 24%, rgba(255, 255, 255, 0) 48%), linear-gradient(315deg, rgba(255, 255, 255, 0.75) 0%, rgba(255, 255, 255, 0.32) 22%, rgba(255, 255, 255, 0) 50%)';
const GLASS_CORE =
  'linear-gradient(117.54deg, rgba(255, 255, 255, 0.5) 0%, rgba(235, 235, 235, 0.37) 20%, rgba(224, 224, 224, 0.286) 32%, rgba(212, 212, 212, 0.21) 46%, rgba(207, 207, 207, 0.176) 58%, rgba(202, 202, 202, 0.14) 70%, rgba(200, 200, 200, 0.125) 82%, rgba(196, 196, 196, 0.1) 100%)';

function GlassRoundButton({
  label,
  icon,
  className,
  onClick,
}: {
  label: string;
  icon: UiIconName;
  className?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className={cn(
        'group flex size-[38px] shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-full text-white shadow-[0px_1.256px_30.137px_0px_rgba(0,0,0,0.18)] transition-[opacity,transform] hover:scale-[1.105] hover:opacity-90',
        className
      )}
    >
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 group-hover:opacity-0"
        style={{ borderRadius: '999px', background: GLASS_IDLE }}
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-200 group-hover:opacity-100"
        style={{ borderRadius: '999px', background: GLASS_HOVER }}
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute backdrop-blur-[15px]"
        style={{
          borderRadius: 'calc(997.5px)',
          inset: '1px',
          backgroundImage: GLASS_CORE,
        }}
      />
      <QsIcon
        name={icon}
        className="relative size-[19px] transition-[width,height] group-hover:size-[21px]"
      />
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* 示例片(轮播里的一张卡):海报 + 视频 + Example 徽标 + 播放条          */
/* ------------------------------------------------------------------ */

interface ExampleMediaProps {
  poster: string | null;
  video: string | null;
  label: string;
  /** 是唯一在播的那张(只有它挂控件、只有它 preload="auto")。 */
  active: boolean;
  paused: boolean;
  muted: boolean;
  progress: number;
  portrait: boolean;
  onTogglePlay: () => void;
  onToggleMute: () => void;
  onProgress: (ratio: number) => void;
  onEnded: () => void;
  registerVideo: (el: HTMLVideoElement | null) => void;
  /** 只有一条示例时循环播(轮播是播完进下一条,不循环)。 */
  loop?: boolean;
}

function ExampleMedia({
  poster,
  video,
  label,
  active,
  paused,
  muted,
  progress,
  portrait,
  onTogglePlay,
  onToggleMute,
  onProgress,
  onEnded,
  registerVideo,
  loop,
}: ExampleMediaProps) {
  return (
    <>
      {video ? (
        <video
          ref={registerVideo}
          src={video}
          poster={poster ?? undefined}
          playsInline
          muted={muted}
          loop={loop}
          preload={active ? 'auto' : 'none'}
          onTimeUpdate={(e) => {
            if (!active) return;
            const el = e.currentTarget;
            onProgress(el.duration ? el.currentTime / el.duration : 0);
          }}
          onEnded={() => {
            if (active) onEnded();
          }}
          className="absolute inset-0 size-full object-cover"
        />
      ) : poster ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={poster}
          alt=""
          className="absolute inset-0 size-full object-cover"
        />
      ) : null}
      <div
        aria-hidden="true"
        className={cn(
          'absolute inset-0 transition-colors duration-[420ms]',
          active ? 'bg-black/20' : 'bg-black/60'
        )}
      />
      <div
        className={cn(
          'absolute flex items-center justify-center bg-[#09090ab3] transition-[opacity,transform] duration-[260ms]',
          portrait
            ? 'top-[12px] left-[12px] h-[32px] rounded-[32px] px-[10px]'
            : 'top-[14px] left-[14px] h-[28px] rounded-full px-[11px]',
          active ? 'translate-y-0 opacity-100' : 'translate-y-[4px] opacity-0'
        )}
      >
        <span className="text-[12px] font-normal whitespace-nowrap text-[#b0b4ba]">
          {label}
        </span>
      </div>
      <div
        className={cn(
          'absolute right-[14px] bottom-[14px] left-[14px] flex items-center gap-[12px] transition-[opacity,transform] duration-[260ms]',
          active
            ? 'translate-y-0 opacity-100'
            : 'pointer-events-none translate-y-[4px] opacity-0'
        )}
      >
        <button
          type="button"
          aria-label={paused ? 'Play preview' : 'Pause preview'}
          onClick={onTogglePlay}
          className="flex size-[16px] shrink-0 cursor-pointer items-center justify-center text-white/90 transition-opacity hover:text-white"
        >
          <QsIcon
            name={paused ? 'PlayFill' : 'PauseFill'}
            className="size-[16px]"
          />
        </button>
        <div className="h-[3px] flex-1 overflow-hidden rounded-full bg-white/25">
          <div
            className="h-full rounded-full bg-white transition-[width] duration-[80ms] ease-linear"
            style={{ width: `${Math.round(progress * 1000) / 10}%` }}
          />
        </div>
        <button
          type="button"
          aria-label={muted ? 'Unmute preview' : 'Mute preview'}
          onClick={onToggleMute}
          className="flex size-[16px] shrink-0 cursor-pointer items-center justify-center text-white/90 transition-opacity hover:text-white"
        >
          <QsIcon
            name={muted ? 'VolumeSlashFill' : 'VolumeHighFill'}
            className="size-[16px]"
          />
        </button>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* 轮播状态(横竖两套版面共用)                                          */
/* ------------------------------------------------------------------ */

function useExampleCarousel(count: number) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(true);
  const [progress, setProgress] = useState(0);
  const videos = useRef(new Map<number, HTMLVideoElement>());

  const go = useCallback(
    (next: number) => {
      if (count === 0) return;
      setIndex(((next % count) + count) % count);
      setProgress(0);
    },
    [count]
  );

  useEffect(() => {
    for (const [i, el] of videos.current) {
      if (i === index) continue;
      el.pause();
      el.currentTime = 0;
    }
    const active = videos.current.get(index);
    if (!active) return;
    active.currentTime = 0;
    if (paused) active.pause();
    else void active.play().catch(() => setPaused(true));
  }, [index, paused]);

  return {
    index,
    go,
    paused,
    progress,
    setProgress,
    muted,
    togglePlay: () => setPaused((v) => !v),
    toggleMute: () => setMuted((v) => !v),
    registerVideo: (i: number) => (el: HTMLVideoElement | null) => {
      if (el) videos.current.set(i, el);
      else videos.current.delete(i);
    },
  };
}

/** 三点指示器;横版竖排在左外侧,竖版横排在下方。 */
function CarouselDots({
  count,
  index,
  onPick,
  className,
}: {
  count: number;
  index: number;
  onPick: (i: number) => void;
  className: string;
}) {
  return (
    <div className={className}>
      {Array.from({ length: count }, (_, i) => (
        <button
          key={i}
          type="button"
          aria-label={`Go to slide ${i + 1}`}
          onClick={() => onPick(i)}
          className={cn(
            'size-[6px] cursor-pointer rounded-full transition-[background-color,transform]',
            i === index ? 'scale-105 bg-white' : 'bg-[#43484e]'
          )}
        />
      ))}
    </div>
  );
}

/** 横版(16:9)—— 三张上下叠,纵向轮播。 */
const LANDSCAPE_SLOTS: CSSProperties[] = [
  {
    top: '52px',
    width: '100%',
    transform: 'translateX(-50%)',
    zIndex: 4,
    boxShadow: 'rgba(0, 0, 0, 0.3) 6px 6px 10px 0px',
  },
  {
    top: '140px',
    width: '80.15%',
    transform: 'translateX(-50%)',
    zIndex: 3,
    boxShadow: 'rgba(0, 0, 0, 0.28) 4px 10px 18px 0px',
  },
  {
    top: '18px',
    width: '80.15%',
    transform: 'translateX(-50%)',
    zIndex: 2,
    boxShadow: 'rgba(0, 0, 0, 0.28) 4px 10px 18px 0px',
  },
];

/** 竖版(9:16)—— 三张扇形展开。 */
const PORTRAIT_SLOTS: CSSProperties[] = [
  {
    transform:
      'translateX(-50%) translate3d(0px, 0px, 0px) rotate(0deg) scale(1)',
    zIndex: 4,
    boxShadow: 'rgba(0, 0, 0, 0.3) 6px 6px 10px 0px',
  },
  {
    transform:
      'translateX(-50%) translate3d(98px, 14px, 0px) rotate(15deg) scale(0.797)',
    zIndex: 3,
    boxShadow: 'rgba(0, 0, 0, 0.28) 4px 10px 18px 0px',
  },
  {
    transform:
      'translateX(-50%) translate3d(-98px, 14px, 0px) rotate(-15deg) scale(0.797)',
    zIndex: 2,
    boxShadow: 'rgba(0, 0, 0, 0.28) 4px 10px 18px 0px',
  },
];

function ExampleCarousel({
  slides,
  portrait,
}: {
  slides: QuickStartSlide[];
  portrait: boolean;
}) {
  const car = useExampleCarousel(slides.length);
  const slotOf = (i: number) => (i - car.index + slides.length) % slides.length;
  const slots = portrait ? PORTRAIT_SLOTS : LANDSCAPE_SLOTS;

  const card = (slide: QuickStartSlide, i: number) => {
    const slot = slotOf(i);
    const active = slot === 0;
    return (
      <div
        key={slide.id}
        style={slots[Math.min(slot, slots.length - 1)]}
        className={cn(
          'absolute left-1/2 overflow-hidden border border-[rgba(214,225,255,0.12)] duration-[680ms] ease-[cubic-bezier(0.22,1,0.36,1)]',
          portrait
            ? 'top-[10px] h-[300px] w-[169px] rounded-[18px] transition-[transform,opacity,filter,box-shadow] will-change-transform md:h-[403px] md:w-[227px]'
            : 'aspect-video rounded-[16px] transition-[top,width,transform,opacity,filter,box-shadow] will-change-[top,width,transform]',
          !active && 'pointer-events-none'
        )}
      >
        <ExampleMedia
          poster={assetUrl(slide.posterKey)}
          video={assetUrl(slide.videoKey)}
          label={slide.label}
          active={active}
          paused={car.paused}
          muted={car.muted}
          progress={car.progress}
          portrait={portrait}
          onTogglePlay={car.togglePlay}
          onToggleMute={car.toggleMute}
          onProgress={car.setProgress}
          onEnded={() => car.go(car.index + 1)}
          registerVideo={car.registerVideo(i)}
        />
      </div>
    );
  };

  if (portrait) {
    const activePoster = assetUrl(slides[car.index]?.posterKey ?? '');
    return (
      <div className="relative z-10 flex w-full max-w-[460px] flex-1 flex-col items-center gap-[4px]">
        <div className="relative mx-auto h-[330px] w-full max-w-[460px] shrink-0 md:h-[432px]">
          <div
            aria-hidden="true"
            style={
              activePoster
                ? { backgroundImage: `url(${activePoster})` }
                : undefined
            }
            className="absolute top-[1px] left-1/2 h-[322px] w-[210px] -translate-x-1/2 rotate-[4.63deg] rounded-[14px] border border-[rgba(214,225,255,0.12)] bg-cover bg-center opacity-[0.88] blur-[81px] md:h-[422px] md:w-[262px]"
          />
          {slides.map(card)}
          <GlassRoundButton
            label="Previous example"
            icon="ArrowLeftBold"
            onClick={() => car.go(car.index - 1)}
            className="absolute top-[146px] left-0 z-20 md:top-[182px]"
          />
          <GlassRoundButton
            label="Next example"
            icon="ArrowRightBold"
            onClick={() => car.go(car.index + 1)}
            className="absolute top-[146px] right-0 z-20 md:top-[182px]"
          />
        </div>
        <CarouselDots
          count={slides.length}
          index={car.index}
          onPick={car.go}
          className="flex gap-[8px]"
        />
      </div>
    );
  }

  return (
    <div className="relative z-10 mt-[15px] h-[360px] w-full max-w-[466px] md:h-[435px]">
      <CarouselDots
        count={slides.length}
        index={car.index}
        onPick={car.go}
        className="absolute top-[158px] left-[2px] z-20 flex flex-col gap-[10px] md:top-[201px] md:left-[-18px]"
      />
      <div className="relative mx-auto h-[332px] w-full">
        {slides.map(card)}
      </div>
      <GlassRoundButton
        label="Previous example"
        icon="ArrowRightBold"
        onClick={() => car.go(car.index - 1)}
        className="absolute top-[1px] left-1/2 z-20 -translate-x-1/2 -rotate-90"
      />
      <GlassRoundButton
        label="Next example"
        icon="ArrowRightBold"
        onClick={() => car.go(car.index + 1)}
        className="absolute top-[318px] left-1/2 z-20 -translate-x-1/2 rotate-90 md:top-[368px]"
      />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 左栏标题                                                            */
/* ------------------------------------------------------------------ */

function Headline({ segments }: { segments: HeadlineSegment[] }) {
  return (
    <h2 className="font-display bg-linear-to-l from-white from-[48%] to-[rgba(255,255,255,0.45)] to-[81%] bg-clip-text text-[28px] leading-[36px] font-semibold tracking-[-0.56px] text-transparent md:text-[32px] md:leading-[40px] md:tracking-[-0.64px]">
      {segments.map((segment) =>
        segment.highlight ? (
          <span
            key={segment.text}
            className="bg-clip-text text-transparent"
            style={{
              backgroundImage:
                'linear-gradient(83.63deg, rgb(255, 255, 255) 0.41%, rgb(251, 35, 194) 131.11%)',
            }}
          >
            {segment.text}
          </span>
        ) : (
          <span key={segment.text}>{segment.text}</span>
        )
      )}
    </h2>
  );
}

function HeadlineBlock({
  spec,
  subtitle,
}: {
  spec: QuickStartSpec;
  subtitle: string;
}) {
  return (
    <div className="relative z-10 flex w-full flex-col items-center gap-[4px] text-center">
      <Headline segments={spec.headline} />
      <p className="text-[13px] leading-[20px] font-medium text-[#b0b4ba]">
        {subtitle}
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 角色库                                                              */
/* ------------------------------------------------------------------ */

function useCharacterLibrary(enabled: boolean) {
  const [entities, setEntities] = useState<CreativeEntity[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!enabled || loaded) return;
    let alive = true;
    void (async () => {
      try {
        const res = await fetch('/api/creative-entities?kind=character');
        const payload = (await res.json()) as {
          success?: boolean;
          data?: { entities?: CreativeEntity[] };
        };
        if (alive && payload.success) setEntities(payload.data?.entities ?? []);
      } catch {
        /* 读不到就只剩 Describe 一条路,不该整只弹窗崩掉。 */
      } finally {
        if (alive) setLoaded(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, [enabled, loaded]);

  return { entities, loaded };
}

/**
 * character`),不是我们此前那颗 `+ Add character` 药丸。选完的角色以芯片
 * 排在卡上方,满额时两张卡整体禁用(`disabled:opacity-50`)。
 */
function CharactersField({
  field,
  picks,
  onChange,
}: {
  field: Extract<QuickStartField, { kind: 'characters' }>;
  picks: CharacterPick[];
  onChange: (next: CharacterPick[]) => void;
}) {
  const [pane, setPane] = useState<'none' | 'import' | 'describe'>('none');
  const [describe, setDescribe] = useState('');
  const { entities, loaded } = useCharacterLibrary(pane === 'import');
  const full = picks.length >= field.max;
  const glyph = assetUrl(QUICK_START_CHARACTER_GLYPH_KEY);

  const add = (pick: CharacterPick) => {
    if (full) return;
    onChange([...picks, pick]);
    setPane('none');
    setDescribe('');
  };

  const cardClass =
    'group relative flex h-full flex-1 cursor-pointer flex-col items-center justify-center gap-[2px] overflow-hidden rounded-[12px] border border-dashed border-[#d9edfe26] p-[8px] transition-colors hover:border-[#ffcbef] disabled:cursor-not-allowed disabled:opacity-50 ' +
    PANEL_GRADIENT +
    ' shadow-[inset_0px_1px_0px_0px_rgba(211,237,248,0.11)]';
  const cardLabel =
    'text-[13px] leading-[20px] font-medium text-[#b0b4ba] transition-colors group-hover:text-[#edeef0]';

  return (
    <div className="flex flex-col gap-[8px]">
      {picks.length > 0 ? (
        <div className="flex flex-wrap items-center gap-[6px]">
          {picks.map((pick) => (
            <span
              key={pick.id}
              className={cn(
                'flex h-[32px] items-center gap-[6px] rounded-[10px] pr-[8px] pl-[6px] text-[12px] text-white',
                NEUTRAL_SOFT
              )}
            >
              {pick.thumbUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={pick.thumbUrl}
                  alt=""
                  className="size-[20px] rounded-[6px] object-cover"
                />
              ) : (
                <span className="flex size-[20px] items-center justify-center rounded-[6px] bg-white/[0.08] text-[10px]">
                  {pick.label.slice(0, 1).toUpperCase()}
                </span>
              )}
              <span className="max-w-[140px] truncate">{pick.label}</span>
              <button
                type="button"
                aria-label={`Remove ${pick.label}`}
                onClick={() => onChange(picks.filter((p) => p.id !== pick.id))}
                className="cursor-pointer text-[#696e77] hover:text-white"
              >
                <QsIcon name="Close" className="size-[12px]" />
              </button>
            </span>
          ))}
        </div>
      ) : null}

      <div className="relative flex h-[94px] w-full items-stretch gap-[4px]">
        <button
          type="button"
          disabled={full}
          onClick={() => setPane(pane === 'import' ? 'none' : 'import')}
          className={cardClass}
        >
          {glyph ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={glyph}
              alt=""
              aria-hidden="true"
              className="h-[52px] w-auto shrink-0 object-contain"
            />
          ) : null}
          <span className={cardLabel}>Import character</span>
        </button>
        <span
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute top-1/2 left-1/2 flex size-[30px] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full text-[11px] leading-[16px] font-medium text-[#b0b4ba] shadow-[0px_1px_15px_0px_rgba(0,0,0,0.18)] backdrop-blur-[8px]',
            PANEL_GRADIENT
          )}
        >
          or
        </span>
        <button
          type="button"
          disabled={full}
          onClick={() => setPane(pane === 'describe' ? 'none' : 'describe')}
          className={cardClass}
        >
          <span
            className={cn(
              'flex size-[46px] items-center justify-center rounded-full text-[#b0b4ba] shadow-[0px_1px_23px_0px_rgba(0,0,0,0.18)]',
              PANEL_GRADIENT
            )}
          >
            <QsIcon name="AiTextGeneration" className="size-[24px]" />
          </span>
          <span className={cardLabel}>Describe character</span>
        </button>
      </div>

      {pane === 'import' ? (
        <div
          className={cn(
            'rounded-[12px] border border-[#d6e1ff1f] p-[8px]',
            PANEL_GRADIENT
          )}
        >
          {!loaded ? (
            <p className="px-[4px] py-[8px] text-[12px] text-[#696e77]">
              Loading…
            </p>
          ) : entities.length === 0 ? (
            <p className="px-[4px] py-[8px] text-[12px] text-[#696e77]">
              No saved characters yet — describe one instead.
            </p>
          ) : (
            <div className="scrollbar-hide max-h-[168px] overflow-y-auto">
              {entities.map((entity) => (
                <button
                  key={entity.id}
                  type="button"
                  onClick={() =>
                    add({
                      id: entity.id,
                      entityId: entity.id,
                      label: entity.name,
                      kind: entity.refs.length > 0 ? 'image' : 'description',
                      description: entity.description ?? undefined,
                      thumbUrl: entity.thumbUrl ?? entity.refs[0] ?? null,
                    })
                  }
                  className="flex w-full cursor-pointer items-center gap-[8px] rounded-[8px] px-[4px] py-[6px] text-left hover:bg-white/[0.06]"
                >
                  {(entity.thumbUrl ?? entity.refs[0]) ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={entity.thumbUrl ?? entity.refs[0]}
                      alt=""
                      className="size-[28px] rounded-[6px] object-cover"
                    />
                  ) : (
                    <span className="size-[28px] rounded-[6px] bg-white/[0.08]" />
                  )}
                  <span className="min-w-0 truncate text-[13px] text-white">
                    {entity.name}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      ) : null}

      {pane === 'describe' ? (
        <div className="flex gap-[8px]">
          <input
            autoFocus
            value={describe}
            onChange={(e) => setDescribe(e.target.value)}
            placeholder="…or describe them — look, style, personality"
            className={cn(
              'h-[40px] min-w-0 flex-1 rounded-[12px] border border-transparent px-[12px] text-[13px] text-white outline-none placeholder:text-[#b0b4ba] placeholder:opacity-60 focus:border-[#ffcbef]',
              PANEL_GRADIENT,
              PANEL_INSET
            )}
          />
          <button
            type="button"
            disabled={!describe.trim()}
            onClick={() =>
              add({
                id: `described-${Date.now()}`,
                label: describe.trim().split(/\s+/).slice(0, 3).join(' '),
                kind: 'description',
                description: describe.trim(),
              })
            }
            className={cn(
              'flex h-[40px] shrink-0 cursor-pointer items-center rounded-[12px] px-[16px] text-[13px] font-medium text-white disabled:cursor-default disabled:opacity-40',
              NEUTRAL_SOFT
            )}
          >
            Add
          </button>
        </div>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 剧本解析的可编辑预览(S3):角色芯片可删/改名,分集大纲可删集/改标题; */
/* 编辑后的版本随 series 载荷提交。                                     */
/* ------------------------------------------------------------------ */

function ScriptParsePreview({
  parsed,
  onChange,
  onAddToCast,
  castRoom,
}: {
  parsed: ScriptParseOutput;
  onChange: (next: ScriptParseOutput) => void;
  onAddToCast: () => void;
  castRoom: number;
}) {
  const [renaming, setRenaming] = useState<number | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  const commitRename = (index: number) => {
    const name = renameDraft.trim().slice(0, 100);
    if (name) {
      onChange({
        ...parsed,
        characters: parsed.characters.map((c, i) =>
          i === index ? { ...c, name } : c
        ),
      });
    }
    setRenaming(null);
  };

  return (
    <div
      className={cn(
        'flex flex-col gap-[10px] rounded-[12px] border border-[#d6e1ff1f] p-[10px]',
        PANEL_GRADIENT
      )}
    >
      <div className="flex flex-col gap-[2px]">
        <p className="text-[13px] leading-[20px] font-medium text-white">
          {parsed.title}
        </p>
        {parsed.logline ? (
          <p className="text-[12px] leading-[16px] text-[#b0b4ba]">
            {parsed.logline}
          </p>
        ) : null}
      </div>

      {parsed.characters.length > 0 ? (
        <div className="flex flex-col gap-[6px]">
          <p className="text-[11px] font-medium tracking-[0.1px] text-[#696e77] uppercase">
            Characters
          </p>
          <div className="flex flex-wrap items-center gap-[6px]">
            {parsed.characters.map((character, i) =>
              renaming === i ? (
                <input
                  key={i}
                  autoFocus
                  value={renameDraft}
                  onChange={(e) => setRenameDraft(e.target.value)}
                  onBlur={() => commitRename(i)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitRename(i);
                    if (e.key === 'Escape') setRenaming(null);
                  }}
                  className={cn(
                    'h-[32px] w-[140px] rounded-[10px] border border-[#ffcbef] px-[8px] text-[12px] text-white outline-none',
                    NEUTRAL_SOFT
                  )}
                />
              ) : (
                <span
                  key={i}
                  className={cn(
                    'flex h-[32px] items-center gap-[6px] rounded-[10px] pr-[8px] pl-[10px] text-[12px] text-white',
                    NEUTRAL_SOFT
                  )}
                >
                  <button
                    type="button"
                    title="Rename"
                    onClick={() => {
                      setRenaming(i);
                      setRenameDraft(character.name);
                    }}
                    className="max-w-[140px] cursor-text truncate"
                  >
                    {character.name}
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove ${character.name}`}
                    onClick={() =>
                      onChange({
                        ...parsed,
                        characters: parsed.characters.filter((_, j) => j !== i),
                      })
                    }
                    className="cursor-pointer text-[#696e77] hover:text-white"
                  >
                    <QsIcon name="Close" className="size-[12px]" />
                  </button>
                </span>
              )
            )}
          </div>
          <button
            type="button"
            disabled={castRoom === 0}
            onClick={onAddToCast}
            className="flex h-[32px] w-fit cursor-pointer items-center gap-[4px] rounded-[40px] border border-[#d6e1ff1f] bg-[#1b1d1f] px-[12px] text-[12px] text-white transition-colors hover:border-[#ff24c5fa] disabled:cursor-default disabled:opacity-40"
          >
            <QsIcon name="AddBold" className="size-[14px]" />
            {castRoom === 0
              ? 'Cast is full'
              : `Add ${parsed.characters.length} to cast`}
          </button>
        </div>
      ) : null}

      <div className="flex flex-col gap-[6px]">
        <p className="text-[11px] font-medium tracking-[0.1px] text-[#696e77] uppercase">
          Episodes
        </p>
        <div className="scrollbar-hide flex max-h-[420px] flex-col gap-[6px] overflow-y-auto">
          {parsed.episodes.map((episode) => (
            <div
              key={episode.index}
              className={cn(
                'flex flex-wrap items-center gap-[8px] rounded-[10px] px-[8px] py-[6px]',
                NEUTRAL_SOFT
              )}
            >
              <span className="shrink-0 text-[11px] font-medium text-[#ff82db]">
                EP{episode.index}
              </span>
              <input
                value={episode.title}
                onChange={(e) =>
                  onChange({
                    ...parsed,
                    episodes: parsed.episodes.map((ep) =>
                      ep.index === episode.index
                        ? { ...ep, title: e.target.value.slice(0, 120) }
                        : ep
                    ),
                  })
                }
                className="h-[24px] min-w-0 flex-1 rounded-[6px] bg-transparent px-[4px] text-[12px] text-white outline-none focus:bg-white/[0.06]"
              />
              {/* 最后一集不许删:契约 episodes 至少一集,删空提交必 400。 */}
              {parsed.episodes.length > 1 ? (
                <button
                  type="button"
                  aria-label={`Remove episode ${episode.index}`}
                  onClick={() =>
                    onChange({
                      ...parsed,
                      episodes: parsed.episodes.filter(
                        (ep) => ep.index !== episode.index
                      ),
                    })
                  }
                  className="shrink-0 cursor-pointer text-[#696e77] hover:text-white"
                >
                  <QsIcon name="Close" className="size-[12px]" />
                </button>
              ) : null}
              <ScriptEpisodePlanEditor
                episode={episode}
                onChange={(next) =>
                  onChange({
                    ...parsed,
                    episodes: parsed.episodes.map((item) =>
                      item.index === episode.index ? next : item
                    ),
                  })
                }
              />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 右栏字段外框:图标 + 标签 + Optional 徽标                             */
/* ------------------------------------------------------------------ */

function FieldShell({
  icon,
  label,
  optional,
  compactIcon,
  children,
}: {
  icon?: QuickStartIconName;
  label: string;
  optional?: boolean;
  compactIcon?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="flex w-full flex-col gap-[4px]">
      <div className="flex w-full items-center gap-[8px] p-[4px]">
        {icon ? (
          <span
            className={cn(
              'flex shrink-0 items-center justify-center text-[#ff82db]',
              compactIcon ? 'size-[20px]' : 'size-[24px]'
            )}
          >
            <QsIcon name={icon} className="size-[20px]" />
          </span>
        ) : null}
        <p className="text-[15px] leading-[24px] font-medium tracking-[-0.08px] text-white">
          {label}
        </p>
        {optional ? (
          <span
            className={cn(
              'rounded-[65px] px-[6px] py-[2px] text-[11px] leading-[16px] font-medium tracking-[0.1px] text-[#b0b4ba]',
              NEUTRAL_SOFT
            )}
          >
            Optional
          </span>
        ) : null}
      </div>
      {children}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* ------------------------------------------------------------------ */

const CTA_BASE =
  'linear-gradient(90deg, rgb(228, 18, 158) 0%, rgb(196, 38, 205) 44%, rgb(158, 62, 232) 56%, rgb(122, 52, 218) 100%)';

const ctaGlow = (opacity: string, matrix: string, stops: string) =>
  `url("data:image/svg+xml;utf8,<svg viewBox='0 0 386 48' xmlns='http://www.w3.org/2000/svg' preserveAspectRatio='none'><rect x='0' y='0' height='100%' width='100%' fill='url(%23grad)' opacity='${opacity}'/><defs><radialGradient id='grad' gradientUnits='userSpaceOnUse' cx='0' cy='0' r='10' gradientTransform='matrix(${matrix})'>${stops}</radialGradient></defs></svg>")`;

const CTA_GLOWS = [
  ctaGlow(
    '0.44999998807907104',
    '-15.056 3.12 -5.5726 -4.9288 342.76 24',
    "<stop stop-color='rgba(149,89,255,1)' offset='0'/><stop stop-color='rgba(176,119,250,1)' offset='0.25'/><stop stop-color='rgba(202,149,245,1)' offset='0.5'/><stop stop-color='rgba(255,208,235,1)' offset='1'/>"
  ),
  ctaGlow(
    '0.5',
    '-32.354 9.6686 -20.195 -12.387 366.78 3.7714',
    "<stop stop-color='rgba(255,64,159,1)' offset='0'/><stop stop-color='rgba(255,64,159,0.4)' offset='1'/>"
  ),
  ctaGlow(
    '1',
    '19.38 -3.0514 8.9442 10.412 39.241 24',
    "<stop stop-color='rgba(251,35,194,0.85)' offset='0'/><stop stop-color='rgba(251,35,194,0.08)' offset='1'/>"
  ),
].join(', ');

function GradientCta({
  label,
  disabled,
  busy,
  onClick,
}: {
  label: string;
  disabled: boolean;
  busy: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'relative flex h-[48px] w-full items-center justify-center gap-[8px] overflow-hidden rounded-[37px] border-0 bg-transparent px-[8px] py-[4px] transition-opacity',
        disabled
          ? 'cursor-not-allowed opacity-50'
          : 'cursor-pointer hover:opacity-95'
      )}
    >
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 rounded-[37px]"
      >
        <span
          className="absolute inset-0 rounded-[37px]"
          style={{ backgroundImage: CTA_BASE }}
        />
        <span
          className="absolute inset-0 rounded-[37px]"
          style={{ backgroundImage: CTA_GLOWS }}
        />
      </span>
      <span className="relative flex min-w-px flex-[1_0_0] items-center justify-center gap-[8px] text-white">
        <span className="text-center text-[14px] leading-[20px] font-bold tracking-[-0.03px] whitespace-nowrap [text-shadow:0px_1px_1px_rgba(0,0,0,0.25)]">
          {busy ? 'Uploading & directing…' : label}
        </span>
        {busy ? null : (
          <QsIcon name="ArrowRight01Bold" className="size-[20px] shrink-0" />
        )}
      </span>
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 rounded-[inherit] shadow-[inset_0px_0px_2px_0px_rgba(255,255,255,0.65)]"
      />
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* 弹窗本体                                                            */
/* ------------------------------------------------------------------ */

export function QuickStartDialog({
  spec,
  source = QUICK_START_EXPOSE_SOURCE.navigation,
  initialTextValues,
  initialDraft,
  onClose,
}: {
  spec: QuickStartSpec;
  source?: QuickStartSource;
  initialTextValues?: Record<string, string>;
  initialDraft?: QuickStartDraft | null;
  onClose: () => void;
}) {
  const router = useRouter();
  const { user, credits, setIsShowSignModal } = useAppContext();

  const draft =
    initialDraft?.configId === spec.id && spec.id === 'micro-drama'
      ? initialDraft
      : null;
  const [variantId, setVariantId] = useState<string | null>(
    draft?.variantId ?? null
  );
  const variant: QuickStartVariant | null = useMemo(
    () => spec.variants?.options.find((o) => o.id === variantId) ?? null,
    [spec.variants, variantId]
  );
  const fields = variant?.fields ?? spec.fields;

  const [values, setValues] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {
      ...draft?.values,
      ...initialTextValues,
    };
    for (const field of spec.fields) {
      if (field.kind !== 'duration' && field.kind !== 'select') continue;
      if (!(field.key in init)) init[field.key] = field.defaultValue;
    }
    return init;
  });
  const [files, setFiles] = useState<Record<string, File[]>>({});
  const [characters, setCharacters] = useState<Record<string, CharacterPick[]>>(
    draft?.characters ?? {}
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<ReactNode>(null);
  const [scrolled, setScrolled] = useState(false);
  const uploadRefs = useRef(new Map<string, HTMLInputElement>());
  const textareaRefs = useRef(new Map<string, HTMLTextAreaElement>());
  /*
   * 剧本导入(micro-drama 整部剧,S3):解析产物可编辑(角色删/改名、
   * 分集删集/改标题),编辑后的版本随 series 载荷提交;「Add to cast」
   * 把角色并进上面的 characters 字段(描述型,提示词沿用 mainCharacters)。
   */
  const [parsedScript, setParsedScript] = useState<ScriptParseOutput | null>(
    draft?.parsedScript ?? null
  );
  const [parsingScript, setParsingScript] = useState(false);
  const [scriptError, setScriptError] = useState<string | null>(null);
  const [scriptNotice, setScriptNotice] = useState<string | null>(null);
  const scriptRevision = useRef(0);

  // 换形态时把默认值补齐(Lyrics/Visualizer 有自己的字段集)。
  useEffect(() => {
    setValues((prev) => {
      const next = { ...prev };
      for (const field of fields) {
        if (field.kind !== 'duration' && field.kind !== 'select') continue;
        if (!(field.key in next)) next[field.key] = field.defaultValue;
      }
      return next;
    });
  }, [fields]);

  // 草稿:值变了防抖写一次(File 存不进 storage,只留标量与角色)。
  useEffect(() => {
    const timer = setTimeout(() => {
      saveQuickStartDraft({
        configId: spec.id,
        source,
        variantId,
        values,
        characters,
        ...(spec.id === 'micro-drama' ? { parsedScript } : {}),
      });
    }, 400);
    return () => clearTimeout(timer);
  }, [spec.id, source, variantId, values, characters, parsedScript]);

  const setValue = (key: string, v: string) => {
    setValues((prev) => ({ ...prev, [key]: v }));
    if (
      key === 'episodes' ||
      key === 'episodeLength' ||
      fields.some((field) => field.key === key && field.kind === 'scriptfile')
    ) {
      scriptRevision.current += 1;
      setParsedScript(null);
      setScriptError(null);
      setScriptNotice(null);
    }
  };

  const ready = fields.every((field) => {
    if (isFieldOptional(field)) return true;
    if (field.kind === 'upload' || field.kind === 'reference') {
      return (files[field.key]?.length ?? 0) > 0;
    }
    if (field.kind === 'characters') {
      return (characters[field.key]?.length ?? 0) > 0;
    }
    return Boolean(values[field.key]?.trim());
  });

  const insertMention = (key: string, label: string) => {
    const el = textareaRefs.current.get(key);
    const current = values[key] ?? '';
    const at = el?.selectionStart ?? current.length;
    const next = `${current.slice(0, at)}@${label} ${current.slice(at)}`;
    setValue(key, next);
    requestAnimationFrame(() => {
      el?.focus();
      const caret = at + label.length + 2;
      el?.setSelectionRange(caret, caret);
    });
  };

  /* ---------------------------------------------------------------- */
  /* 剧本解析(micro-drama 整部剧):FileReader 直读进 values,解析走      */
  /* /api/director/scripts/parse —— 长文本绝不走聊天管(契约头注)。     */
  /* ---------------------------------------------------------------- */

  const castField = fields.find(
    (f): f is Extract<QuickStartField, { kind: 'characters' }> =>
      f.kind === 'characters'
  );
  const castPicks = (castField && characters[castField.key]) || [];
  const castRoom = castField
    ? Math.max(0, castField.max - castPicks.length)
    : 0;

  const parseScript = async (
    field: Extract<QuickStartField, { kind: 'scriptfile' }>
  ) => {
    const text = (values[field.key] ?? '').trim();
    if (text.length < DIRECTOR_SCRIPT_TEXT_MIN || parsingScript) return;
    if (!user) {
      setIsShowSignModal(true);
      return;
    }
    setParsingScript(true);
    setScriptError(null);
    const revision = scriptRevision.current;
    try {
      /* 集数/单集时长按配置里的字段取(整部剧品类才有),没有就让模型自己定。 */
      const hasEpisodes = fields.some((f) => f.key === 'episodes');
      const hasLength = fields.some((f) => f.key === 'episodeLength');
      const res = await fetch('/api/director/scripts/parse', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          text,
          ...(hasEpisodes
            ? {
                targetEpisodes:
                  Number.parseInt(values.episodes ?? '', 10) || undefined,
              }
            : {}),
          ...(hasLength
            ? {
                episodeSeconds:
                  Number.parseInt(values.episodeLength ?? '', 10) || undefined,
              }
            : {}),
        }),
      });
      const payload = (await res.json()) as {
        success: boolean;
        data?: ScriptParseOutput;
        error?: { code: string; message: string };
      };
      // Editing the source or episode settings invalidates an in-flight parse.
      if (revision !== scriptRevision.current) return;
      if (!payload.success || !payload.data) {
        if (payload.error?.code === 'unauthenticated') {
          setIsShowSignModal(true);
          return;
        }
        throw new Error(payload.error?.code ?? 'unknown');
      }
      setParsedScript(payload.data);
    } catch (err) {
      if (revision !== scriptRevision.current) return;
      console.error('[director] script parse failed', err);
      setScriptError(
        'Could not parse the script — you can still create the series with the outline only.'
      );
    } finally {
      setParsingScript(false);
    }
  };

  /** 解析出的角色一键并进 characters 字段(满额/已存在的名字跳过)。 */
  const addParsedCharacters = () => {
    if (!parsedScript || !castField || castRoom === 0) return;
    const existing = new Set(castPicks.map((p) => p.label));
    const additions = parsedScript.characters
      .filter((c) => !existing.has(c.name))
      .slice(0, castRoom)
      .map((c, i) => ({
        id: `script-${Date.now()}-${i}`,
        label: c.name,
        kind: 'description' as const,
        description: [c.personality, c.appearance].filter(Boolean).join('. '),
      }));
    if (additions.length === 0) return;
    setCharacters((prev) => ({
      ...prev,
      [castField.key]: [...(prev[castField.key] ?? []), ...additions],
    }));
  };

  /* ---------------------------------------------------------------- */
  /* 提交                                                              */
  /* ---------------------------------------------------------------- */

  const uploadOne = useCallback(async (file: File): Promise<string> => {
    const form = new FormData();
    form.append('file', file);
    const res = await fetch('/api/storage/upload-media', {
      method: 'POST',
      body: form,
    });
    const payload = (await res.json()) as {
      success?: boolean;
      data?: { url?: string };
    };
    if (!payload.success || !payload.data?.url)
      throw new Error('upload failed');
    return payload.data.url;
  }, []);

  const submit = async () => {
    if (!ready || submitting) return;

    // 进场闸放在**上传之前**:未登录 / 余额不足都不该先把文件传完。
    if (!user) {
      setIsShowSignModal(true);
      return;
    }
    const available = credits?.availableCredits;
    if (available != null && available < DIRECTOR_MIN_ENTRY_BALANCE_CREDITS) {
      setError(
        <>
          You need at least {DIRECTOR_MIN_ENTRY_BALANCE_CREDITS} credits to
          start a Director project (you have {available}).{' '}
          <a href="/pricing" className="underline">
            Get credits
          </a>
          .
        </>
      );
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const assets: BriefContext['assets'] = {};
      const assetLists: BriefContext['assetLists'] = {};
      const references: BriefContext['references'] = {};

      for (const field of fields) {
        if (field.kind !== 'upload' && field.kind !== 'reference') continue;
        const list = files[field.key] ?? [];
        if (list.length === 0) continue;
        const label =
          field.kind === 'upload' ? field.referenceLabel : 'Reference';
        const uploaded: UploadedRef[] = [];
        for (const [index, file] of list.entries()) {
          uploaded.push({
            label: list.length > 1 ? `${label} ${index + 1}` : label,
            url: await uploadOne(file),
          });
        }
        if (field.kind === 'reference') {
          references[field.key] = uploaded;
        } else if ((field.max ?? 1) > 1) {
          assetLists[field.key] = uploaded;
        } else {
          assets[field.referenceLabel] = uploaded[0];
        }
      }

      const brief = (variant?.buildBrief ?? spec.buildBrief)({
        text: values,
        assets,
        assetLists,
        references,
        characters,
      });

      /*
       * 整部剧(micro-drama S3):带 series 载荷 = 建一部剧(EP1 + series
       * doc),不是单体 story;其余九类 buildSeriesPayload 回 undefined,
       * 提交体与原来一模一样。
       */
      const series = buildSeriesPayload(fields, values, parsedScript);
      const entityIds = [
        ...new Set(
          Object.values(characters).flatMap((picks) =>
            picks.flatMap((pick) => (pick.entityId ? [pick.entityId] : []))
          )
        ),
      ];

      const res = await fetch('/api/director/stories', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          brief,
          ...(series ? { series } : {}),
          ...(entityIds.length ? { entityIds } : {}),
        }),
      });
      const payload = (await res.json()) as {
        success: boolean;
        data?: { project: { id: string }; story: { id: string } };
        error?: { code: string };
      };
      if (!payload.success || !payload.data) {
        if (payload.error?.code === 'unauthenticated') {
          setIsShowSignModal(true);
          setSubmitting(false);
          return;
        }
        if (payload.error?.code === 'insufficient_credits') {
          setError(
            <>
              Not enough credits.{' '}
              <a href="/pricing" className="underline">
                Get credits
              </a>
              .
            </>
          );
          setSubmitting(false);
          return;
        }
        throw new Error(payload.error?.code ?? 'unknown');
      }
      clearQuickStartDraft();
      router.push(
        `/suite/director/${payload.data.story.id}?mode=chat&projectId=${payload.data.project.id}&kickoff=1`
      );
    } catch (err) {
      console.error('[director] quick start submit failed', err);
      setError('Something went wrong — please try again.');
      setSubmitting(false);
    }
  };

  /* ---------------------------------------------------------------- */
  /* 字段渲染                                                          */
  /* ---------------------------------------------------------------- */

  const renderField = (field: QuickStartField): ReactNode => {
    const optional = isFieldOptional(field);
    switch (field.kind) {
      case 'textarea': {
        const v = values[field.key] ?? '';
        const mentions = field.mentionsFromKey
          ? (characters[field.mentionsFromKey] ?? [])
          : [];
        return (
          <FieldShell
            key={field.key}
            icon={field.icon}
            label={field.label}
            optional={optional}
          >
            {mentions.length > 0 ? (
              <div className="flex flex-wrap gap-[4px] px-[4px] pb-[4px]">
                {mentions.map((pick) => (
                  <button
                    key={pick.id}
                    type="button"
                    onClick={() => insertMention(field.key, pick.label)}
                    className={cn(
                      'h-[24px] cursor-pointer rounded-full px-[8px] text-[11px] text-[#b0b4ba] hover:text-white',
                      NEUTRAL_SOFT
                    )}
                  >
                    @{pick.label}
                  </button>
                ))}
              </div>
            ) : null}
            <div
              className={cn(
                'relative flex flex-col gap-[12px] overflow-hidden rounded-[12px] border border-transparent px-[12px] py-[10px] transition-colors focus-within:border-[#ffcbef] hover:border-[#d9edff5c]',
                PANEL_GRADIENT,
                PANEL_INSET,
                field.controlClassName ?? 'h-[92px]'
              )}
            >
              <textarea
                ref={(el) => {
                  if (el) textareaRefs.current.set(field.key, el);
                  else textareaRefs.current.delete(field.key);
                }}
                maxLength={field.maxLength}
                value={v}
                onChange={(e) => setValue(field.key, e.target.value)}
                placeholder={field.placeholder}
                className="min-h-0 flex-1 resize-none bg-transparent text-[13px] leading-[20px] text-white outline-none placeholder:text-[#b0b4ba] placeholder:opacity-60"
              />
              <p className="shrink-0 text-right text-[12px] leading-[16px] font-medium tracking-[0.05px]">
                <span className="text-white">{v.length}</span>
                <span className="text-[#696e77]">/{field.maxLength}</span>
              </p>
            </div>
          </FieldShell>
        );
      }

      case 'name':
        return (
          <FieldShell
            key={field.key}
            icon={field.sectionIcon}
            label={field.sectionLabel}
            optional={optional}
          >
            <input
              value={values[field.key] ?? ''}
              onChange={(e) => setValue(field.key, e.target.value)}
              placeholder={field.placeholder}
              className={cn(
                'h-[40px] w-full rounded-[12px] border border-transparent px-[12px] text-[13px] text-white transition-colors outline-none placeholder:text-[#b0b4ba] placeholder:opacity-60 hover:border-[#d9edff5c] focus:border-[#ffcbef]',
                PANEL_GRADIENT,
                PANEL_INSET
              )}
            />
          </FieldShell>
        );

      case 'chips': {
        const v = values[field.key] ?? '';
        const isCustom = v.startsWith('custom:');
        return (
          <FieldShell
            key={field.key}
            icon={field.sectionIcon}
            label={field.sectionLabel}
            optional={optional}
          >
            <div className="flex flex-wrap gap-[4px] px-[4px]">
              {field.options.map((option) => {
                const active = option.custom ? isCustom : v === option.label;
                return (
                  <button
                    key={option.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() =>
                      setValue(
                        field.key,
                        option.custom
                          ? isCustom
                            ? ''
                            : 'custom:'
                          : v === option.label
                            ? ''
                            : option.label
                      )
                    }
                    className={cn(
                      'flex h-[34px] cursor-pointer items-center gap-[4px] rounded-[40px] border bg-[#1b1d1f] px-[12px] py-[8px] text-[12px] leading-[16px] font-normal tracking-[0.05px] transition-colors focus-visible:outline-none',
                      active
                        ? 'border-[#ff24c5fa] text-white'
                        : 'border-[#d6e1ff1f] text-[#696e77] hover:text-white'
                    )}
                  >
                    {option.icon ? (
                      <QsIcon
                        name={option.icon}
                        className="size-[16px] shrink-0 text-white"
                      />
                    ) : null}
                    {option.label}
                  </button>
                );
              })}
            </div>
            {isCustom ? (
              <input
                autoFocus
                value={v.slice('custom:'.length)}
                onChange={(e) =>
                  setValue(field.key, `custom:${e.target.value}`)
                }
                placeholder="Describe your own style…"
                className={cn(
                  'mt-[4px] h-[40px] w-full rounded-[12px] border border-transparent px-[12px] text-[13px] text-white outline-none placeholder:text-[#b0b4ba] placeholder:opacity-60 focus:border-[#ffcbef]',
                  PANEL_GRADIENT,
                  PANEL_INSET
                )}
              />
            ) : null}
          </FieldShell>
        );
      }

      case 'style': {
        const v = values[field.key] ?? '';
        return (
          <FieldShell
            key={field.key}
            icon={field.sectionIcon}
            label={field.sectionLabel}
            optional={optional}
          >
            <div className="grid grid-cols-4 gap-[8px] px-[4px]">
              {field.options.map((option) => {
                const active = v === option.label;
                const src = assetUrl(option.imageKey);
                return (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() =>
                      setValue(field.key, active ? '' : option.label)
                    }
                    className={cn(
                      'relative aspect-square cursor-pointer overflow-hidden rounded-[12px] border transition-colors',
                      active
                        ? 'border-[#ff24c5fa]'
                        : 'border-[#d6e1ff1f] hover:border-[#d9edff5c]'
                    )}
                  >
                    {src ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={src}
                        alt={option.label}
                        className="size-full object-cover"
                      />
                    ) : null}
                    <span className="absolute inset-x-0 bottom-0 bg-black/60 px-[4px] py-[2px] text-center text-[11px] leading-[16px] font-medium text-white">
                      {option.label}
                    </span>
                    {active ? (
                      <span className="absolute top-[4px] right-[4px] flex size-[16px] items-center justify-center rounded-full bg-[#fb23c2] text-white">
                        <QsIcon name="CheckBold" className="size-[10px]" />
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </FieldShell>
        );
      }

      case 'duration': {
        const raw = values[field.key] ?? field.defaultValue;
        const fallback = Number(field.defaultValue.replace(/s$/, ''));
        const seconds = Number(raw.replace(/s$/, '')) || fallback;
        return (
          <FieldShell
            key={field.key}
            icon={field.sectionIcon}
            label={field.sectionLabel}
            optional={optional}
          >
            {field.key === 'episodeLength' ? (
              <div className="flex gap-[6px]">
                {[180, 300, 600].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    aria-pressed={seconds === preset}
                    onClick={() => setValue(field.key, `${preset}s`)}
                    className={cn(
                      'h-[28px] rounded-full border px-[10px] text-[12px] text-white',
                      seconds === preset
                        ? 'border-[#fb23c2] bg-[#fb23c2]/10'
                        : 'border-white/15'
                    )}
                  >
                    {preset / 60} min
                  </button>
                ))}
              </div>
            ) : null}
            <DurationRow
              label={field.sectionLabel}
              min={field.min}
              max={field.max}
              step={field.step}
              seconds={seconds}
              onChange={(next) => setValue(field.key, `${next}s`)}
            />
          </FieldShell>
        );
      }

      case 'select':
        return (
          <FieldShell
            key={field.key}
            icon={field.sectionIcon}
            label={field.sectionLabel}
            optional={optional}
          >
            <div className="flex flex-wrap gap-[4px] px-[4px]">
              {field.options.map((option) => {
                const active =
                  (values[field.key] ?? field.defaultValue) === option.label;
                return (
                  <button
                    key={option.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setValue(field.key, option.label)}
                    className={cn(
                      'flex h-[34px] cursor-pointer items-center rounded-[40px] border bg-[#1b1d1f] px-[12px] text-[12px] leading-[16px] tracking-[0.05px] transition-colors',
                      active
                        ? 'border-[#ff24c5fa] text-white'
                        : 'border-[#d6e1ff1f] text-[#696e77] hover:text-white'
                    )}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          </FieldShell>
        );

      case 'upload':
      case 'reference': {
        const list = files[field.key] ?? [];
        const max =
          field.kind === 'upload'
            ? (field.max ?? 1)
            : (field.max ?? QUICK_START_REFERENCE_MAX);
        const accept = (field.mediaTypes ?? ['image', 'video', 'audio'])
          .map((t) => ACCEPT[t])
          .join(',');
        const glyph =
          field.kind === 'upload'
            ? assetUrl(field.glyphKey ?? '')
            : assetUrl(QUICK_START_REFERENCE_GLYPH_KEY);
        const glyphIcon = field.kind === 'upload' ? field.glyphIcon : undefined;
        const subtitle =
          field.uploadSubtitle ??
          (field.kind === 'reference' ? QUICK_START_REFERENCE_SUBTITLE : '');
        const count =
          field.kind === 'reference' && field.showCount
            ? ` (${list.length}/${max})`
            : '';
        return (
          <FieldShell
            key={field.key}
            icon={field.sectionIcon}
            label={`${field.sectionLabel}${count}`}
            optional={optional}
            compactIcon
          >
            <button
              type="button"
              aria-label={
                field.kind === 'upload'
                  ? field.uploadTitle
                  : 'Upload your assets'
              }
              onClick={() => uploadRefs.current.get(field.key)?.click()}
              className={cn(
                'flex h-[100px] w-full cursor-pointer items-center justify-start gap-[12px] rounded-[12px] border border-dashed border-[#d9edfe26] px-[8px] text-left transition-colors hover:border-[#ffcbef]',
                PANEL_GRADIENT
              )}
            >
              {glyph ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={glyph}
                  alt=""
                  aria-hidden="true"
                  className="size-[60px] shrink-0 rounded-[12px] object-cover"
                />
              ) : (
                <span
                  className={cn(
                    'flex size-[60px] shrink-0 items-center justify-center rounded-[12px] text-[#b0b4ba]',
                    NEUTRAL_SOFT
                  )}
                >
                  <QsIcon
                    name={glyphIcon ?? 'UploadArrowBold'}
                    className="size-[24px]"
                  />
                </span>
              )}
              <div className="flex min-w-0 flex-col gap-[2px]">
                <p className="text-[13px] leading-[20px] text-[#edeef0]">
                  {list.length > 0 ? (
                    <>
                      <span className="font-medium">{list.length}</span>
                      {` file${list.length > 1 ? 's' : ''} selected`}
                    </>
                  ) : field.kind === 'upload' ? (
                    <span className="font-medium">{field.uploadTitle}</span>
                  ) : (
                    <>
                      <span className="font-medium">Upload</span> your assets
                    </>
                  )}
                </p>
                <p className="truncate text-[12px] leading-[16px] font-normal tracking-[0.05px] text-[#696e77]">
                  {list.length > 0
                    ? list.map((f) => f.name).join(', ')
                    : subtitle}
                </p>
              </div>
            </button>
            <input
              ref={(el) => {
                if (el) uploadRefs.current.set(field.key, el);
                else uploadRefs.current.delete(field.key);
              }}
              type="file"
              accept={accept}
              multiple={max > 1}
              className="hidden"
              onChange={(e) => {
                const picked = [...(e.target.files ?? [])].slice(0, max);
                setFiles((prev) => ({ ...prev, [field.key]: picked }));
                e.target.value = '';
              }}
            />
          </FieldShell>
        );
      }

      case 'scriptfile': {
        /* 剧本导入:FileReader 客户端直读(不过上传路由),超限截断并提示。 */
        const v = values[field.key] ?? '';
        const loaded = v.trim().length > 0;
        return (
          <FieldShell
            key={field.key}
            label={field.sectionLabel}
            optional={optional}
          >
            <button
              type="button"
              aria-label={field.sectionLabel}
              onClick={() => uploadRefs.current.get(field.key)?.click()}
              className={cn(
                'flex min-h-[72px] w-full cursor-pointer items-center justify-start gap-[12px] rounded-[12px] border border-dashed border-[#d9edfe26] px-[12px] py-[10px] text-left transition-colors hover:border-[#ffcbef]',
                PANEL_GRADIENT
              )}
            >
              <span
                className={cn(
                  'flex size-[40px] shrink-0 items-center justify-center rounded-[12px] text-[#b0b4ba]',
                  NEUTRAL_SOFT
                )}
              >
                <QsIcon name="UploadArrowBold" className="size-[20px]" />
              </span>
              <div className="flex min-w-0 flex-col gap-[2px]">
                <p className="text-[13px] leading-[20px] text-[#edeef0]">
                  {loaded ? (
                    <>
                      <span className="font-medium">
                        {v.length.toLocaleString()}
                      </span>
                      {' characters loaded'}
                    </>
                  ) : (
                    <span className="font-medium">Import your script</span>
                  )}
                </p>
                <p className="truncate text-[12px] leading-[16px] font-normal tracking-[0.05px] text-[#696e77]">
                  {loaded
                    ? 'Click to replace the file'
                    : `TXT / Markdown, up to ${field.maxChars.toLocaleString()} characters`}
                </p>
              </div>
            </button>
            <input
              ref={(el) => {
                if (el) uploadRefs.current.set(field.key, el);
                else uploadRefs.current.delete(field.key);
              }}
              type="file"
              accept=".txt,.md,.markdown,text/plain,text/markdown"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (!file) return;
                const reader = new FileReader();
                reader.onload = () => {
                  const raw =
                    typeof reader.result === 'string' ? reader.result : '';
                  const over = raw.length > field.maxChars;
                  setValue(
                    field.key,
                    over ? raw.slice(0, field.maxChars) : raw
                  );
                  setScriptNotice(
                    over
                      ? `Script was cut to the first ${field.maxChars.toLocaleString()} characters.`
                      : null
                  );
                  /* 换了剧本,旧解析就是另一份文档的产物 —— 清掉,免得
                     把旧角色表提交进新剧。 */
                  setParsedScript(null);
                  setScriptError(null);
                };
                reader.readAsText(file);
              }}
            />
            <textarea
              aria-label="Full series script"
              placeholder="Or paste your full script here…"
              value={v}
              maxLength={field.maxChars}
              onChange={(e) => setValue(field.key, e.target.value)}
              className={cn(
                'min-h-[120px] w-full resize-y rounded-[12px] border border-[#d6e1ff1f] px-[12px] py-[10px] text-[13px] leading-[20px] text-[#edeef0] outline-none placeholder:text-[#696e77] focus:border-[#ffcbef]',
                PANEL_GRADIENT
              )}
            />
            <p className="px-[4px] text-[11px] text-[#696e77]">
              {v.length.toLocaleString()} / {field.maxChars.toLocaleString()}
              {' characters'}
            </p>
            {scriptNotice ? (
              <p className="px-[4px] text-[12px] leading-[16px] text-[#b0b4ba]">
                {scriptNotice}
              </p>
            ) : null}
            {loaded ? (
              <div className="flex items-center gap-[8px] px-[4px]">
                <button
                  type="button"
                  disabled={
                    parsingScript || v.trim().length < DIRECTOR_SCRIPT_TEXT_MIN
                  }
                  onClick={() => void parseScript(field)}
                  className="flex h-[32px] cursor-pointer items-center rounded-[40px] border border-[#d6e1ff1f] bg-[#1b1d1f] px-[12px] text-[12px] text-white transition-colors hover:border-[#ff24c5fa] disabled:cursor-default disabled:opacity-40 disabled:hover:border-[#d6e1ff1f]"
                >
                  {parsingScript
                    ? 'Parsing…'
                    : parsedScript
                      ? 'Re-parse script'
                      : 'Parse script'}
                </button>
                {v.trim().length < DIRECTOR_SCRIPT_TEXT_MIN ? (
                  <span className="text-[11px] text-[#696e77]">
                    At least {DIRECTOR_SCRIPT_TEXT_MIN} characters to parse
                  </span>
                ) : null}
              </div>
            ) : null}
            {scriptError ? (
              <p className="px-[4px] text-[12px] text-[#ff7a8a]">
                {scriptError}
              </p>
            ) : null}
            {parsedScript ? (
              <ScriptParsePreview
                parsed={parsedScript}
                onChange={(next) => {
                  setParsedScript({
                    ...next,
                    episodes: next.episodes.map((episode, index) => ({
                      ...episode,
                      index: index + 1,
                    })),
                  });
                  setValues((prev) => ({
                    ...prev,
                    episodes: String(next.episodes.length),
                  }));
                }}
                onAddToCast={addParsedCharacters}
                castRoom={castRoom}
              />
            ) : null}
          </FieldShell>
        );
      }

      case 'characters': {
        const picks = characters[field.key] ?? [];
        return (
          <FieldShell
            key={field.key}
            icon={field.sectionIcon}
            label={`${field.sectionLabel} (${picks.length}/${field.max})`}
            optional={optional}
          >
            <CharactersField
              field={field}
              picks={picks}
              onChange={(next) =>
                setCharacters((prev) => ({ ...prev, [field.key]: next }))
              }
            />
          </FieldShell>
        );
      }
    }
  };

  /* ---------------------------------------------------------------- */
  /* 渲染                                                              */
  /* ---------------------------------------------------------------- */

  const portrait = spec.previewVariant !== 'landscape';
  const pickingVariant = Boolean(spec.variants) && variant == null;

  const card = (
    <div
      data-name="Quick Start dialog"
      className={cn(
        'flex max-h-[min(626px,calc(100vh-48px))] min-h-0 w-full flex-col overflow-hidden rounded-[24px] border border-[#d6e1ff0a] shadow-[0px_1px_0px_0px_rgba(0,0,0,0.18)] md:h-[626px] md:flex-row',
        PANEL_GRADIENT
      )}
    >
      {pickingVariant && spec.variants ? (
        <div className="flex min-h-0 w-full flex-1 flex-col items-center justify-center gap-[30px] overflow-y-auto px-[20px] py-[30px]">
          <HeadlineBlock spec={spec} subtitle={spec.variants.pickerSubtitle} />
          <div className="flex w-full flex-wrap items-start justify-center gap-[8px]">
            {spec.variants.options.map((option) => (
              <VariantCard
                key={option.id}
                option={option}
                onPick={() => setVariantId(option.id)}
              />
            ))}
          </div>
        </div>
      ) : (
        <>
          {/* 左栏 580:没有形态的品类是三条示例轮播;选完形态的是单条示例。 */}
          {variant && spec.variants ? (
            <div className="relative flex shrink-0 flex-col items-center overflow-hidden px-[20px] py-[30px] md:h-full md:w-[580px]">
              <div className="flex min-h-0 w-full flex-1 flex-col items-center gap-[20px]">
                {/*
                  key 挂 variant.id 是必须的:换形态只换 <video src>,不换
                  组件实例的话播放 effect 不重跑,新样片会停在第一帧。
                */}
                <VariantPreview
                  key={variant.id}
                  variant={variant}
                  onPrev={() => setVariantId(neighbour(spec, variant, -1))}
                  onNext={() => setVariantId(neighbour(spec, variant, 1))}
                />
                <div className="flex w-full shrink-0 flex-col items-center gap-[8px]">
                  <div className="flex items-center justify-center gap-[4px] rounded-[40px] bg-white/[0.04] p-[4px]">
                    {spec.variants.options.map((option) => (
                      <button
                        key={option.id}
                        type="button"
                        onClick={() => setVariantId(option.id)}
                        className={cn(
                          'font-display relative flex cursor-pointer flex-col items-center justify-center rounded-[40px] border-[1.5px] px-[20px] py-[8px] text-[14px] leading-[20px] font-medium text-white transition-colors duration-300 ease-out focus-visible:outline-none',
                          option.id === variant.id
                            ? 'border-[#ff24c5fa] bg-white/10'
                            : 'border-transparent bg-white/5 hover:bg-white/10'
                        )}
                      >
                        {option.label}
                        {option.badge ? (
                          <span className="absolute top-[-4px] right-0 flex items-center justify-center rounded-[34px] bg-[#22ff461f] px-[6px] text-[11px] leading-[16px] font-bold tracking-[0.1px] text-[#1dda68] italic">
                            {option.badge.toUpperCase()}
                          </span>
                        ) : null}
                      </button>
                    ))}
                  </div>
                  <p className="text-center text-[13px] leading-[20px] text-[#696e77]">
                    {spec.variants.switcherCaption}
                  </p>
                </div>
              </div>
            </div>
          ) : (
            <div
              className={cn(
                'relative flex shrink-0 flex-col items-center overflow-hidden rounded-t-[30px] px-[20px] py-[30px] md:h-full md:w-[580px] md:rounded-tl-[30px] md:rounded-tr-none md:rounded-br-none md:rounded-bl-[30px]',
                portrait ? 'min-h-[320px] gap-[30px]' : 'min-h-[520px]'
              )}
            >
              <HeadlineBlock spec={spec} subtitle={spec.subtitle} />
              <ExampleCarousel slides={spec.slides} portrait={portrait} />
            </div>
          )}

          {/* 右栏 426:字段表单 + 底部渐变 CTA。 */}
          <div className="relative flex min-h-0 flex-1 flex-col rounded-b-[30px] md:w-[426px] md:rounded-tr-[30px] md:rounded-br-[30px] md:rounded-bl-none">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 rounded-[inherit] shadow-[inset_0px_0px_0px_1px_rgba(214,225,255,0.02),inset_0px_1px_0px_0px_rgba(217,237,254,0.15)]"
              style={{ backgroundColor: OVERLAY_BASE }}
            />
            <div
              onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 0)}
              className="scrollbar-hide relative z-10 flex min-h-0 flex-1 flex-col gap-[20px] overflow-y-auto px-[20px] pt-[20px] pb-[12px]"
            >
              <div className="flex flex-col gap-[20px]">
                {fields.map(renderField)}
                {error ? (
                  <p className="text-[12px] text-[#ff7a8a]">{error}</p>
                ) : null}
              </div>
            </div>
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 bottom-[88px] z-10 h-[20px]"
              style={{
                backgroundImage: `linear-gradient(to bottom, transparent, ${OVERLAY_BASE})`,
              }}
            />
            <div
              aria-hidden="true"
              className={cn(
                'pointer-events-none absolute inset-x-0 top-0 z-10 h-[56px] rounded-t-[inherit] transition-opacity duration-150 ease-out',
                scrolled ? 'opacity-100' : 'opacity-0'
              )}
              style={{
                backgroundImage: `linear-gradient(to bottom, ${OVERLAY_BASE} 25%, transparent)`,
              }}
            />
            <div className="relative z-10 shrink-0">
              <div className="flex w-full flex-col items-center p-[20px]">
                <GradientCta
                  label={spec.ctaLabel}
                  disabled={!ready || submitting || parsingScript}
                  busy={submitting}
                  onClick={() => void submit()}
                />
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );

  return (
    <Dialog.Root open onOpenChange={(next) => (next ? null : onClose())}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-[#09090ab3] backdrop-blur-lg" />
        <Dialog.Content
          style={{ maxWidth: 1070 }}
          className="fixed top-1/2 left-1/2 z-40 max-h-[min(626px,calc(100vh-48px))] w-[calc(100vw-32px)] -translate-x-1/2 -translate-y-1/2 border-0 bg-transparent p-0 shadow-none outline-none"
        >
          <Dialog.Title className="sr-only">Quick Start</Dialog.Title>
          <Dialog.Description className="sr-only">
            {spec.subtitle}
          </Dialog.Description>
          <div className="relative mx-auto w-full" style={{ maxWidth: 1006 }}>
            <Dialog.Close
              aria-label="Close"
              style={{ left: 'calc(100% + 16px)' }}
              className={cn(
                'absolute top-0 z-10 hidden size-[48px] cursor-pointer items-center justify-center rounded-full text-[#b0b4ba] transition-colors hover:bg-[#ddeaf814] active:bg-[#d3edf81c] md:flex',
                NEUTRAL_SOFT
              )}
            >
              <QsIcon name="Close" className="size-[20px]" />
            </Dialog.Close>
            {/* 窄屏放不下外挂的关闭钮,收回卡内右上角。 */}
            <Dialog.Close
              aria-label="Close"
              className="absolute top-[12px] right-[12px] z-20 flex size-[36px] cursor-pointer items-center justify-center rounded-full bg-[#09090ab3] text-white md:hidden"
            >
              <QsIcon name="Close" className="size-[18px]" />
            </Dialog.Close>
            {card}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function neighbour(
  spec: QuickStartSpec,
  current: QuickStartVariant,
  delta: number
): string {
  const options = spec.variants?.options ?? [];
  if (options.length === 0) return current.id;
  const at = options.findIndex((o) => o.id === current.id);
  const next =
    (((at + delta) % options.length) + options.length) % options.length;
  return options[next].id;
}

/* ------------------------------------------------------------------ */
/* 形态选择页的立卡(230×436)                                          */
/* ------------------------------------------------------------------ */

function VariantCard({
  option,
  onPick,
}: {
  option: QuickStartVariant;
  onPick: () => void;
}) {
  const poster = assetUrl(option.examplePosterKey);
  const video = assetUrl(option.exampleVideoKey);
  const ref = useRef<HTMLVideoElement>(null);
  return (
    <div
      onMouseEnter={() => void ref.current?.play().catch(() => undefined)}
      onMouseLeave={() => {
        const el = ref.current;
        if (!el) return;
        el.pause();
        el.currentTime = 0;
      }}
      className="group relative flex h-[436px] w-[230px] flex-col items-center gap-[8px] rounded-[16px] border-2 border-transparent bg-[#d8f4f60a] px-[4px] pt-[8px] pb-[4px] transition-colors duration-300 ease-out hover:border-[#ff24c5fa]"
    >
      <button
        type="button"
        aria-label={option.label}
        onClick={onPick}
        className="absolute inset-0 z-[1] cursor-pointer rounded-[inherit] focus-visible:outline-none"
      />
      <div className="flex w-full flex-col items-center px-[8px] py-[4px]">
        <p className="w-full truncate text-center text-[15px] leading-[24px] font-semibold tracking-[-0.08px] text-white">
          {option.label}
        </p>
      </div>
      <div className="relative flex min-h-0 w-full flex-1 flex-col justify-end overflow-clip rounded-[12px]">
        {poster ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={poster}
            alt=""
            style={
              option.coverObjectPosition
                ? { objectPosition: option.coverObjectPosition }
                : undefined
            }
            className="absolute inset-0 size-full rounded-[12px] object-cover"
          />
        ) : null}
        {video ? (
          <video
            ref={ref}
            src={video}
            poster={poster ?? undefined}
            muted
            loop
            playsInline
            preload="none"
            className="absolute inset-0 size-full rounded-[12px] object-cover opacity-0 transition-opacity duration-300 ease-out group-hover:opacity-100"
          />
        ) : null}
        <div
          aria-hidden="true"
          className="absolute inset-x-0 bottom-0 h-[55%] max-h-[220px] bg-gradient-to-b from-transparent to-black to-[80%]"
        />
        <div className="relative flex flex-col items-center gap-[10px] p-[8px] pt-[16px]">
          <p className="w-full text-center text-[12px] leading-[16px] font-normal tracking-[0.05px] text-white/70">
            {option.description}
          </p>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 选完形态后左栏的单条示例(hover 才出 Previous/Next style)             */
/* ------------------------------------------------------------------ */

function VariantPreview({
  variant,
  onPrev,
  onNext,
}: {
  variant: QuickStartVariant;
  onPrev: () => void;
  onNext: () => void;
}) {
  const car = useExampleCarousel(1);
  return (
    <div className="group relative flex min-h-0 w-full flex-1 items-center justify-center">
      <div
        style={{ aspectRatio: '227 / 404' }}
        className="relative h-full max-h-[436px] overflow-hidden rounded-[12px] border border-[#d6e1ff1f] shadow-[6px_6px_10px_0px_rgba(0,0,0,0.3)]"
      >
        <ExampleMedia
          poster={assetUrl(variant.examplePosterKey)}
          video={assetUrl(variant.exampleVideoKey)}
          label="Example"
          active
          paused={car.paused}
          muted={car.muted}
          progress={car.progress}
          portrait
          onTogglePlay={car.togglePlay}
          onToggleMute={car.toggleMute}
          onProgress={car.setProgress}
          loop
          onEnded={() => car.setProgress(0)}
          registerVideo={car.registerVideo(0)}
        />
      </div>
      <GlassRoundButton
        label="Previous style"
        icon="ArrowLeftBold"
        onClick={onPrev}
        className="absolute top-1/2 left-[calc(50%-192px)] z-20 -translate-y-1/2 opacity-0 group-hover:opacity-100"
      />
      <GlassRoundButton
        label="Next style"
        icon="ArrowRightBold"
        onClick={onNext}
        className="absolute top-1/2 right-[calc(50%-192px)] z-20 -translate-y-1/2 opacity-0 group-hover:opacity-100"
      />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* ------------------------------------------------------------------ */

function DurationRow({
  label,
  min,
  max,
  step,
  seconds,
  onChange,
}: {
  label: string;
  min: number;
  max: number;
  step: number;
  seconds: number;
  onChange: (next: number) => void;
}) {
  const trackRef = useRef<HTMLSpanElement>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const pct = ((seconds - min) / (max - min)) * 100;

  const clamp = (v: number) =>
    Math.min(max, Math.max(min, Math.round(v / step) * step));

  const pick = (clientX: number) => {
    const box = trackRef.current?.getBoundingClientRect();
    if (!box || box.width === 0) return;
    const ratio = Math.min(1, Math.max(0, (clientX - box.left) / box.width));
    onChange(clamp(min + ratio * (max - min)));
  };

  const commit = () => {
    const parsed = Number(draft.replace(/[^\d]/g, ''));
    if (Number.isFinite(parsed) && parsed > 0) onChange(clamp(parsed));
    setEditing(false);
  };

  return (
    <div className="flex h-[40px] w-full items-stretch gap-px">
      <div
        className={cn(
          'relative flex flex-1 items-center overflow-hidden rounded-l-[20px] px-[12px]',
          PANEL_GRADIENT,
          PANEL_INSET
        )}
      >
        <span
          className="relative flex w-full touch-none items-center select-none"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            pick(e.clientX);
          }}
          onPointerMove={(e) => {
            if (e.buttons === 1) pick(e.clientX);
          }}
        >
          <span
            ref={trackRef}
            className="relative h-[6px] w-full grow overflow-hidden rounded-[18px] bg-[#ddeaf814]"
          >
            <span
              className="absolute h-full rounded-[18px] bg-[#fb23c2]"
              style={{ left: '0%', right: `${100 - pct}%` }}
            />
          </span>
          <span
            className="absolute"
            style={{
              transform: 'translateX(-50%)',
              left: `calc(${pct}% + ${3 - (pct / 100) * 6}px)`,
            }}
          >
            <span
              role="slider"
              tabIndex={0}
              aria-label={label}
              aria-valuemin={min}
              aria-valuemax={max}
              aria-valuenow={seconds}
              aria-orientation="horizontal"
              onKeyDown={(e) => {
                if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
                  e.preventDefault();
                  onChange(clamp(seconds - step));
                } else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
                  e.preventDefault();
                  onChange(clamp(seconds + step));
                }
              }}
              className="block h-[16px] w-[6px] cursor-pointer rounded-[4px] bg-white focus-visible:outline-none"
            />
          </span>
        </span>
      </div>
      <div
        className={cn(
          'relative flex w-[60px] shrink-0 items-center justify-center overflow-hidden rounded-r-[20px] px-[7px]',
          PANEL_GRADIENT,
          PANEL_INSET
        )}
      >
        {editing ? (
          <input
            autoFocus
            value={draft}
            inputMode="numeric"
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commit();
              if (e.key === 'Escape') setEditing(false);
            }}
            className="size-full bg-transparent text-center text-[13px] leading-[20px] font-medium text-[#edeef0] outline-none"
          />
        ) : (
          <button
            type="button"
            onClick={() => {
              setDraft(String(seconds));
              setEditing(true);
            }}
            className="flex size-full cursor-pointer items-center justify-center text-[13px] leading-[20px] font-medium text-[#edeef0]"
          >
            {seconds}s
          </button>
        )}
      </div>
    </div>
  );
}
