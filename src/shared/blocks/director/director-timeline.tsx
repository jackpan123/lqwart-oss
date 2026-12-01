'use client';

/**
 * Timeline 视图:中央预览 + 底部时间轴 dock。
 *
 * diffs/editor-timeline.md,几何/配色常量集中在 ./timeline-model.ts。
 *
 * - dock 是 `rounded-[16px]` 抬升卡(渐变面 + 顶部内高光),不是分割线;
 * - 工具行 = `Chat to edit` | `Manual edit ⌄`(**空项目时同一个位置是
 *   `Create Video ⌄`**)| 分隔 | `Add shot ⌄`,选中 clip 时后面再挂
 *   `Split / Duplicate / Download / Delete`;
 * - 左 gutter 44px(12 内边距 + 32 按钮位),轨高 video 56、其余 **24**;
 * - 标尺 26px 自适应密度 SVG,内容区 `padding-left: 8`(TIMELINE_LEAD_PX);
 * - 播放头 `#FF24C5`,9×13 盾形把手 + 9px 命中区,可拖;
 * - 缩放 10~500 px/s 对数滑杆,缩放锚播放头,⌘/Ctrl+滚轮锚鼠标;
 * - 空轨内联加钮只有音乐/配音两条(`Add Caption` 在两份 DOM 里都是 0 次)。
 *
 * 2026-09-06 第三批补的三条(都是上一批诚实标注的遗留):
 * - **新 story 自带一条 0→5s 占位 clip**(落库,`ensureDirectorBoardSeed`)——
 *   正好 5 秒,时码 `00:00:05`;
 * - **轨道静音/隐藏落库**(0077 `director_timeline_track`),不再是刷新即丢的
 *   内存态;
 * - **视频 clip 的真帧条**:浏览器端逐秒抽帧(见 timeline-video-frames.ts,
 *   那里写清了为什么不走 `/cdn-cgi/media` 边缘取帧),抽不到的格子仍旧压
 *   抓到的那一刻它自己也正是这层兜底。
 *
 * 线上真 bug J-4(字幕在库里、时间轴第 4 轨全白)的根因与修法见
 * timeline-model.ts 的 `trackKeyOf`:轨归属只认 clip 自己的 trackId 后缀,
 * 不再和「板对象报出来的 storyId」做全等比较。
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Captions,
  Clapperboard,
  Copy,
  Download,
  Eye,
  EyeOff,
  Loader2,
  MessageSquareText,
  Mic,
  Music,
  Pencil,
  Scissors,
  Trash2,
  Volume2,
  VolumeX,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { toast } from 'sonner';

import { corsSafeUrl } from '@/shared/blocks/image-suite/asset-url';
import type {
  DirectorBoard,
  DirectorClip,
  DirectorClipPatchInput,
  DirectorShot,
} from '@/shared/contracts/director';
import { clipEditState } from '@/shared/contracts/director-clip-edit';
import {
  directorCanvasStyle,
  directorPictureStyle,
  directorVisualTransform,
  type DirectorVisualTransform,
} from '@/shared/contracts/director-visual';
import {
  directorClipSpeedPatch,
  directorPictureClipAt,
  directorResourceLeftTrimPatch,
} from '@/shared/lib/director-timeline-timing';
import { cn } from '@/shared/lib/utils';

import { type DrawerMusicModel } from './director-asset-drawer';
import { DirectorCaptionOverlay } from './director-caption-overlay';
import { DirectorEditorAssets } from './director-editor-assets';
import { DirectorFilterControls } from './director-filter-controls';
import { DirectorFilterPreview } from './director-filter-preview';
import { PANEL_SURFACE } from './director-panel-ui';
import type { DirectorShotAction } from './director-shot-view';
import { DirectorStageEmptyState } from './director-stage-empty-state';
import { DirectorStandalonePreview } from './director-stage-standalone-preview';
import { formatTimecode } from './director-stage-timecode';
import { DirectorStageTransport } from './director-stage-transport';
import { useDirectorStudioT } from './director-studio-i18n';
import { DirectorTransformControls } from './director-transform-controls';
import { shotThumbUrl } from './shot-media';
import { TimelineAddButton } from './timeline-add-button';
import { TimelineChipClip } from './timeline-chip-clip';
import {
  TimelineClipContextMenu,
  type TimelineContextMenuEntry,
} from './timeline-clip-context-menu';
import { TimelineClipFrame } from './timeline-clip-frame';
import {
  buildClipMention,
  insertMentionIntoComposer,
  shotNumber,
} from './timeline-clip-mention';
import {
  clampZoom,
  CLIP_PAD,
  clipDurationMs,
  clipTimelineEndMs,
  groupClipsByTrack,
  MIN_CLIP_SPAN_MS,
  msToPx,
  PLAYHEAD_COLOR,
  pxToMs,
  RULER_HEIGHT,
  sliderToZoom,
  TIMELINE_LEAD_PX,
  timelineTracks,
  TRACK_ACCENT,
  TRACK_GAP_PX,
  trackAreaHeight,
  trackKeyOf,
  ZOOM_BUTTON_FACTOR,
  ZOOM_DEFAULT,
  ZOOM_MIN,
  zoomToSlider,
  type TimelineTrack,
  type TimelineTrackKey,
} from './timeline-model';
import { resolveDirectorPictureClip } from './timeline-picture';
import { rippleAppliesTo, rippleUpdates } from './timeline-ripple';
import { TimelineRuler } from './timeline-ruler';
import { TimelineShotClipBody } from './timeline-shot-clip-body';
import {
  collectSnapPoints,
  nextClipStartMs,
  overlapsExisting,
  prevClipEndMs,
  reorderInsertionMs,
  snapStart,
} from './timeline-snap';
import {
  TimelineIconButton,
  TimelineSplitButton,
  TimelineToolButton,
  TimelineToolDivider,
  type TimelineSplitMenuItem,
} from './timeline-split-button';
import {
  mediaTypeOf,
  timelineToolFaceFor,
  timelineToolsFor,
  type TimelineMediaType,
  type TimelineToolEntry,
} from './timeline-tools';
import { TimelineTrimPanel } from './timeline-trim-panel';
import { holdFrameExtraction } from './timeline-video-frames';
import { TimelineZoomSlider } from './timeline-zoom-slider';
import type { DirectorBoardApi } from './use-director-board';
import type { DirectorTimelineApi } from './use-director-timeline';
import { useAssetLibraryColumn } from './use-editor-layout';
import { useTimelinePlayback } from './use-timeline-playback';

const DEFAULT_CAPTION_STYLE = {
  fontFamily: 'Inter',
  fontSize: 24,
  fontWeight: 'Regular',
  color: '#FFFFFF',
};

const ADD_FACE: Record<
  'shot' | 'music' | 'voiceover' | 'caption',
  { label: string; icon: typeof Music }
> = {
  shot: { label: 'addShot', icon: Clapperboard },
  music: { label: 'addMusic', icon: Music },
  voiceover: { label: 'addVoiceover', icon: Mic },
  caption: { label: 'addCaption', icon: Captions },
};

const OVERSCAN_PX = 400;
const FOLLOW_EDGE_PX = 48;

type Selection =
  | { type: 'none' }
  | { type: 'clip'; clipId: string }
  | { type: 'multi-clip'; clipIds: string[] }
  | { type: 'track'; trackId: string };

function toggleSelection(current: Selection, clipId: string): Selection {
  if (current.type === 'clip') {
    return current.clipId === clipId
      ? { type: 'none' }
      : { type: 'multi-clip', clipIds: [current.clipId, clipId] };
  }
  if (current.type === 'multi-clip') {
    const next = current.clipIds.includes(clipId)
      ? current.clipIds.filter((id) => id !== clipId)
      : [...current.clipIds, clipId];
    if (next.length === 0) return { type: 'none' };
    if (next.length === 1) return { type: 'clip', clipId: next[0] };
    return { type: 'multi-clip', clipIds: next };
  }
  return { type: 'clip', clipId };
}

function selectedIdsOf(selection: Selection): string[] {
  if (selection.type === 'clip') return [selection.clipId];
  if (selection.type === 'multi-clip') return selection.clipIds;
  return [];
}

function shotById(
  board: DirectorBoard | null,
  shotId: string | null
): DirectorShot | null {
  if (!board || !shotId) return null;
  return (
    board.scenes.flatMap((s) => s.shots).find((s) => s.id === shotId) ?? null
  );
}

/**
 * 抓指针。播放头竖杆会用 `elementsFromPoint` 把 pointerdown **转发**给底下的
 * 裁剪把手,那是一个手工 dispatch 的事件、pointerId 不对应活跃指针 ——
 * 直接 setPointerCapture 会抛 NotFoundError 把整条拖拽打断。
 */
function capturePointer(e: React.PointerEvent) {
  try {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  } catch {
    /* 转发来的合成事件抓不住指针:退回冒泡到容器上的 pointermove,行为不变。 */
  }
}

/** 输入态里不吃快捷键(composer 是 contenteditable、属性面板是 input)。 */
function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    return (el as HTMLInputElement).type !== 'range';
  }
  return false;
}

export function DirectorTimelineView({
  board,
  boardApi,
  timeline,
  previewSignal,
  previewStartShotId,
  locked,
  onEditShot,
  onShotAction,
  onInsertShot,
  onChatToEdit,
  onUploadShotMedia,
  generatingShotIds,
}: {
  board: DirectorBoard | null;
  /**
   * 板的 **API**(不是 `board` 那份数据)。素材面板的上传(文件 → 末尾场景
   * 新建镜头 → 落版本)与资源卡菜单里的 `Add to scene ▸` 靠它;不传就那两
   * 项不长(不摆点了没反应的钮)。
   */
  boardApi?: DirectorBoardApi;
  timeline: DirectorTimelineApi;
  /** 顶栏 Preview 钮的播放信号:变化即连播(批②-B)。 */
  previewSignal?: number;
  previewStartShotId?: string | null;
  /** 素材抽屉 Music Generate 的模型(批②-C;缺席=禁用态)。 */
  drawerMusicModel?: DrawerMusicModel | null;
  /** 示例只读模式:抽屉动作全禁用带锁提示。 */
  locked?: boolean;
  onEditShot: (shotId: string) => void;
  onShotAction: (action: DirectorShotAction, shotId: string) => void;
  onInsertShot: (shotId: string, where: 'before' | 'after') => void;
  /**
   * `Chat to edit`:把 clip 当 @mention 送进 agent 输入框。
   * 壳还没接线时退到 DOM 直投(见 timeline-clip-mention),不是空钮。
   */
  onChatToEdit?: (mention: {
    clipId: string;
    label: string;
    text: string;
  }) => void;
  /** `Upload Media` 工具项;缺席则该项置灰带原因。 */
  onUploadShotMedia?: (shotId: string) => void;
  /**
   * 正在生成的镜头 id(壳的 generation 环已经有这份数据,Shot 视图在用)。
   * 缺席时 clip 上不画生成中叠层 —— 宁可不画,也不拿"没有激活版本"当
   * 生成中(那是空镜头,画个转圈就是假状态)。
   */
  generatingShotIds?: readonly string[];
}) {
  const t = useDirectorStudioT();
  const [selection, setSelection] = useState<Selection>({ type: 'none' });
  const [playheadMs, setPlayheadMs] = useState(0);
  const [assetsCollapsed, setAssetsCollapsed] = useState(false);
  const [visualDraft, setVisualDraft] = useState<{
    id: string;
    visual: DirectorVisualTransform;
  } | null>(null);
  const [pxPerSec, setPxPerSec] = useState(ZOOM_DEFAULT);
  const [busy, setBusy] = useState(false);
  const [toolError, setToolError] = useState<string | null>(null);
  const [trimPanelOpen, setTrimPanelOpen] = useState(false);
  const [scrollLeft, setScrollLeft] = useState(0);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportW, setViewportW] = useState(900);
  const [dockHeight, setDockHeight] = useState(306);
  /* 右栏宽度(可拖、持久化),见 use-editor-layout.ts。 */
  const column = useAssetLibraryColumn();
  const [menuAt, setMenuAt] = useState<{
    x: number;
    y: number;
    clipId: string;
  } | null>(null);

  /** 全屏预览弹层(站内 90vw,不是 requestFullscreen)。 */
  const [fullscreenOpen, setFullscreenOpen] = useState(false);

  const audioUploadRef = useRef<HTMLInputElement>(null);
  const uploadTrackRef = useRef<'bgm' | 'vo'>('bgm');
  const contentRef = useRef<HTMLDivElement>(null);
  const previewBoxRef = useRef<HTMLDivElement>(null);
  const revealClipIdRef = useRef<string | null>(null);
  const lastFollowRef = useRef(0);

  const storyId = board?.story.id ?? '';
  const tracks = useMemo(
    () =>
      timelineTracks(storyId)
        .filter(
          (t) =>
            t.key !== 'filters' ||
            timeline.clips.some((c) => c.kind === 'filter')
        )
        .map((t) =>
          t.key === 'filters'
            ? {
                ...t,
                height: Math.max(
                  36,
                  timeline.clips.filter((c) => c.kind === 'filter').length *
                    44 -
                    8
                ),
              }
            : t
        ),
    [storyId, timeline.clips]
  );
  const byTrack = useMemo(
    () => groupClipsByTrack(timeline.clips),
    [timeline.clips]
  );

  /* ---------------- 轨道开关(0077,落库) ---------------- */

  /**
   * gutter 上每轨那颗按钮的真相源 = **库里的 director_timeline_track**。
   * 此前它只活在播放引擎的 `useState` 里:点了有反应,刷新就回去,换台
   *
   * 只读示例壳的 stub 没有 `patchTrack`,那里退回引擎自己的内存态
   * (示例本来就不该往库里写东西)。
   */
  const trackPrefs = timeline.tracks;
  const persistTracks = !!timeline.patchTrack && !!trackPrefs;
  const trackOffMap = useMemo(() => {
    const out = new Map<TimelineTrackKey, boolean>();
    for (const track of tracks) {
      const row = trackPrefs?.find((p) => p.trackId === track.id);
      // 字幕轨是 👁 隐藏,其余是 🔊 静音 —— 两位分开存,语义不同。
      out.set(
        track.key,
        track.type === 'text' || track.type === 'filter'
          ? !!row?.hidden
          : !!row?.muted
      );
    }
    return out;
  }, [tracks, trackPrefs]);

  const selectedIds = selectedIdsOf(selection);
  const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selected =
    selection.type === 'clip'
      ? (timeline.clips.find((c) => c.id === selection.clipId) ?? null)
      : null;

  /*
   * 片子的**真时长** —— 运输条读的是这个。此前这里压着一条
   * `Math.max(15_000, …)` 地板:空项目的总长显示成 `00:15`,一部 8 秒的
   * 片子也显示成 15 秒,用户以为后面还有 7 秒没渲染出来。地板本来是给
   * **标尺**用的(空轨也得画得出格子),两件事分开算。
   */
  const totalMs = timeline.clips.reduce(
    (max, c) => Math.max(max, clipTimelineEndMs(c)),
    0
  );
  /** 标尺至少画满 15 秒,免得空项目连一根刻度都没有。 */
  const rulerSpanMs = Math.max(15_000, totalMs);
  const contentWidth = Math.max(
    viewportW - TIMELINE_LEAD_PX,
    msToPx(rulerSpanMs, pxPerSec) + 300
  );
  const areaHeight = trackAreaHeight(tracks);

  /* ---------------- 连播 ---------------- */

  const videoClips = byTrack.get('video')!;
  const previewClip = directorPictureClipAt(
    videoClips,
    totalMs > 0 && playheadMs >= totalMs ? totalMs - 1 : playheadMs
  );
  const previewPicture = previewClip
    ? resolveDirectorPictureClip(board, previewClip)
    : null;
  const previewCaption = byTrack
    .get('captions')!
    .find(
      (c) =>
        playheadMs >= c.timelineStartMs && playheadMs < clipTimelineEndMs(c)
    );

  const audioClips = useMemo(
    () => [...byTrack.get('bgm')!, ...byTrack.get('vo')!],
    [byTrack]
  );
  const playback = useTimelinePlayback({
    playheadMs,
    setPlayheadMs,
    totalMs,
    videoClip:
      previewPicture?.mediaType === 'video' ? previewPicture.clip : null,
    audioClips,
  });
  /** 某轨是不是关着的(落库态优先;示例壳退回引擎内存态)。 */
  const isTrackOff = useCallback(
    (key: TimelineTrackKey) =>
      persistTracks ? !!trackOffMap.get(key) : playback.mutedTracks.has(key),
    [persistTracks, trackOffMap, playback.mutedTracks]
  );
  const [filterDraft, setFilterDraft] = useState<{
    id: string;
    intensity: number;
  } | null>(null);
  const captionsHidden = isTrackOff('captions');

  /**
   * 落库的开关 → 播放引擎。引擎只管"这一帧要不要出声",持久化在库里,
   * 两者职责不同 —— 所以这里是**单向采纳**:只在目标集合真的变了的时候
   * 纠一次,不跟引擎抢状态,也不在每次渲染里重复 toggle。
   */
  const appliedTrackOffRef = useRef<string | null>(null);
  useEffect(() => {
    if (!persistTracks) return;
    const wanted = tracks
      .filter((t) => trackOffMap.get(t.key))
      .map((t) => t.key);
    const signature = wanted.join(',');
    if (appliedTrackOffRef.current === signature) return;
    appliedTrackOffRef.current = signature;
    const want = new Set<string>(wanted);
    for (const track of tracks) {
      if (playback.mutedTracks.has(track.key) !== want.has(track.key)) {
        playback.toggleTrackMuted(track.key);
      }
    }
  }, [persistTracks, tracks, trackOffMap, playback]);

  /** 拨开关:落库(乐观)或退回引擎内存态。 */
  const toggleTrackOff = useCallback(
    (track: TimelineTrack) => {
      const next = !isTrackOff(track.key);
      if (persistTracks && timeline.patchTrack) {
        void timeline.patchTrack(
          track.id,
          track.type === 'text' || track.type === 'filter'
            ? { hidden: next }
            : { muted: next }
        );
        return;
      }
      playback.toggleTrackMuted(track.key);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isTrackOff, persistTracks, timeline.patchTrack, playback.toggleTrackMuted]
  );

  const run = useCallback(
    async (fn: () => Promise<unknown>) => {
      if (busy) return;
      setBusy(true);
      try {
        await fn();
      } finally {
        setBusy(false);
      }
    },
    [busy]
  );

  /* 批量 / 切分是可选口(只读示例壳的 stub 没有):判空降级,不硬调。 */
  const patchMany = useCallback(
    async (patches: { clipId: string; patch: DirectorClipPatchInput }[]) => {
      if (timeline.patchClips) return timeline.patchClips(patches);
      for (const { clipId, patch } of patches) {
        await timeline.patchClip(clipId, patch);
      }
      return true;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [timeline.patchClips, timeline.patchClip]
  );

  /* ---------------- 缩放(锚播放头 / 锚鼠标) ---------------- */

  /* 缩放/播放头的最新值进 ref:applyZoom 与滚轮监听要恒定引用,不然
     播放时每帧重挂一次 wheel 监听(rAF 主时钟每 16ms 改一次 playheadMs)。 */
  const zoomStateRef = useRef({ pxPerSec, playheadMs });
  zoomStateRef.current = { pxPerSec, playheadMs };
  /** 缩放后要写的 scrollLeft:等布局按新宽度更新完再写,否则被旧宽度钳掉。 */
  const pendingScrollRef = useRef<number | null>(null);

  const applyZoom = useCallback((next: number, anchorPx?: number) => {
    const el = contentRef.current;
    const { pxPerSec: from, playheadMs: head } = zoomStateRef.current;
    const to = clampZoom(next);
    if (to === from) return;
    if (el) {
      const left = el.scrollLeft;
      pendingScrollRef.current =
        anchorPx != null
          ? // 锚鼠标:`c=Math.max(0,(a+s)/i*l-a)`
            Math.max(0, ((anchorPx + left) / from) * to - anchorPx)
          : // 锚播放头:`s=Math.max(0, i*r-(i*t-n))`
            Math.max(0, (head / 1000) * to - ((head / 1000) * from - left));
    }
    setPxPerSec(to);
  }, []);

  useLayoutEffect(() => {
    const el = contentRef.current;
    const pending = pendingScrollRef.current;
    if (!el || pending == null) return;
    pendingScrollRef.current = null;
    el.scrollLeft = pending;
  }, [pxPerSec]);

  useEffect(() => {
    const el = contentRef.current;
    if (!el) return;
    /* React 的 onWheel 是 passive 的,preventDefault 无效 —— 必须原生挂。 */
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const anchor = e.clientX - rect.left - TIMELINE_LEAD_PX;
      const factor = Math.exp(-e.deltaY / 300);
      applyZoom(zoomStateRef.current.pxPerSec * factor, anchor);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [applyZoom]);

  /* 视口宽/滚动位置:虚拟化与自动滚动都要读。 */
  useEffect(() => {
    const el = contentRef.current;
    if (!el) return;
    const sync = () => {
      setViewportW(el.clientWidth);
      setScrollLeft(el.scrollLeft);
      setScrollTop(el.scrollTop);
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  /* ---------------- 自动滚动 ---------------- */

  const revealRange = useCallback((leftPx: number, rightPx: number) => {
    const el = contentRef.current;
    if (!el) return;
    const pad = Math.min(FOLLOW_EDGE_PX, Math.max(0, (rightPx - leftPx) / 2));
    const from = el.scrollLeft;
    const width = el.clientWidth;
    if (rightPx > from + pad && leftPx < from + width - pad) return;
    el.scrollTo({
      left: Math.min(
        Math.max(0, leftPx - FOLLOW_EDGE_PX),
        Math.max(0, el.scrollWidth - width)
      ),
      behavior: 'smooth',
    });
  }, []);

  /* 播放跟随:播放头离右边 <48px 就平滑追,600ms 内不重复触发。 */
  useEffect(() => {
    if (!playback.playing) return;
    const el = contentRef.current;
    if (!el) return;
    const px = TIMELINE_LEAD_PX + msToPx(playheadMs, pxPerSec);
    const from = el.scrollLeft;
    const width = el.clientWidth;
    if (px <= from + width - FOLLOW_EDGE_PX && px >= from) return;
    const now = Date.now();
    if (now - lastFollowRef.current < 600) return;
    lastFollowRef.current = now;
    el.scrollTo({
      left: Math.min(
        Math.max(0, px - FOLLOW_EDGE_PX),
        Math.max(0, el.scrollWidth - width)
      ),
      behavior: 'smooth',
    });
  }, [playheadMs, playback.playing, pxPerSec]);

  /* 新建的 clip 滚进视口。 */
  useEffect(() => {
    const id = revealClipIdRef.current;
    if (!id) return;
    const clip = timeline.clips.find((c) => c.id === id);
    if (!clip) return;
    revealClipIdRef.current = null;
    revealRange(
      TIMELINE_LEAD_PX + msToPx(clip.timelineStartMs, pxPerSec),
      TIMELINE_LEAD_PX + msToPx(clipTimelineEndMs(clip), pxPerSec)
    );
  }, [timeline.clips, pxPerSec, revealRange]);

  /* ---------------- seek / 播放头拖动 ---------------- */

  const seekTo = useCallback(
    (ms: number) => {
      const clamped = Math.max(0, Math.min(Math.round(ms), totalMs));
      setPlayheadMs(clamped);
      playback.seek(clamped);
    },
    [playback, totalMs]
  );

  const msFromClientX = useCallback(
    (clientX: number) => {
      const el = contentRef.current;
      if (!el) return 0;
      const rect = el.getBoundingClientRect();
      return pxToMs(
        clientX - rect.left + el.scrollLeft - TIMELINE_LEAD_PX,
        pxPerSec
      );
    },
    [pxPerSec]
  );

  const scrubRef = useRef(false);
  const beginScrub = (e: React.PointerEvent) => {
    playback.pause();
    scrubRef.current = true;
    capturePointer(e);
    seekTo(msFromClientX(e.clientX));
  };
  const moveScrub = (e: React.PointerEvent) => {
    if (!scrubRef.current) return;
    seekTo(msFromClientX(e.clientX));
  };
  const endScrub = () => {
    scrubRef.current = false;
  };

  /* ---------------- 裁剪(拖 clip 边) ---------------- */

  const [trimDraft, setTrimDraft] = useState<{
    clipId: string;
    edge: 'left' | 'right';
    deltaMs: number;
  } | null>(null);
  const trimDraftRef = useRef(trimDraft);
  trimDraftRef.current = trimDraft;
  const trimSessionRef = useRef<{
    clip: DirectorClip;
    edge: 'left' | 'right';
    startX: number;
    sourceDurMs: number | null;
    trackKey: TimelineTrackKey;
    anchorMs: number;
  } | null>(null);

  /**
   * 视频镜头到源时长 —— **可以超过当前 source_out**,不是钉死在原窗口。
   */
  const trimExtendCapMs = (clip: DirectorClip, media: TimelineMediaType) => {
    const current = clip.sourceOutMs ?? clipDurationMs(clip);
    if (clip.kind === 'text') return Math.max(current, 60_000);
    if (clip.kind === 'shot' && media === 'image')
      return Math.max(current, 20_000);
    return current;
  };

  const clampTrimDelta = (
    session: NonNullable<typeof trimSessionRef.current>,
    rawMs: number
  ): number => {
    const { clip, edge, trackKey } = session;
    const peers = byTrack.get(trackKey) ?? [];
    const speed = clip.speed || 1;
    const start = clip.timelineStartMs;
    const end = clipTimelineEndMs(clip);
    // 邻居钳位:右不越过下一条起点,左不越过前一条结尾。
    const rightBound =
      clip.kind === 'filter'
        ? Infinity
        : nextClipStartMs(peers, clip.id, start);
    const leftBound =
      clip.kind === 'filter' ? 0 : prevClipEndMs(peers, clip.id, start);

    if (clip.kind === 'shot') {
      const inMs = clip.sourceInMs ?? 0;
      const outMs = clip.sourceOutMs ?? 0;
      const shot = shotById(board, clip.shotId);
      const active = shot?.versions.find((v) => v.id === shot.activeVersionId);
      const media = mediaTypeOf(active?.type);
      if (edge === 'right') {
        const lo = (inMs + MIN_CLIP_SPAN_MS * speed - outMs) / speed;
        const capSource =
          session.sourceDurMs != null
            ? Math.max(session.sourceDurMs, trimExtendCapMs(clip, media))
            : trimExtendCapMs(clip, media);
        const hiSource = (capSource - outMs) / speed;
        const hiNeighbour = rightBound - end;
        return Math.min(Math.max(rawMs, lo), hiSource, hiNeighbour);
      }
      const lo = Math.max(-inMs / speed, leftBound - start);
      const hi = (outMs - MIN_CLIP_SPAN_MS * speed - inMs) / speed;
      return Math.min(Math.max(rawMs, lo), hi);
    }

    const dur = clipDurationMs(clip);
    if (edge === 'right') {
      const hi = rightBound - end;
      return Math.min(Math.max(rawMs, MIN_CLIP_SPAN_MS - dur), hi);
    }
    return Math.min(Math.max(rawMs, leftBound - start), dur - MIN_CLIP_SPAN_MS);
  };

  const beginTrim = (
    e: React.PointerEvent,
    clip: DirectorClip,
    edge: 'left' | 'right'
  ) => {
    e.stopPropagation();
    e.preventDefault();
    const shot = shotById(board, clip.shotId);
    const active = shot?.versions.find((v) => v.id === shot.activeVersionId);
    const srcDurS = (
      active?.resourceMetadata as { duration?: number } | undefined
    )?.duration;
    playback.pause();
    trimSessionRef.current = {
      clip,
      edge,
      startX: e.clientX,
      sourceDurMs: srcDurS ? Math.round(srcDurS * 1000) : null,
      trackKey: trackKeyOf(clip) ?? 'video',
      anchorMs: playheadMs,
    };
    capturePointer(e);
    setTrimDraft({ clipId: clip.id, edge, deltaMs: 0 });
  };

  const moveTrim = (e: React.PointerEvent) => {
    const session = trimSessionRef.current;
    if (!session) return;
    const rawMs = pxToMs(e.clientX - session.startX, pxPerSec);
    const deltaMs = clampTrimDelta(session, rawMs);
    setTrimDraft({ clipId: session.clip.id, edge: session.edge, deltaMs });

    const start = session.clip.timelineStartMs;
    const dur = clipDurationMs(session.clip);
    const previewMs =
      session.edge === 'left'
        ? start + deltaMs
        : Math.max(start, start + dur + deltaMs - 1);
    setPlayheadMs(Math.max(0, Math.round(previewMs)));
    playback.seek(Math.max(0, Math.round(previewMs)));
  };

  const endTrim = () => {
    const session = trimSessionRef.current;
    const draft = trimDraftRef.current;
    trimSessionRef.current = null;
    setTrimDraft(null);
    if (!session) return;
    seekTo(session.anchorMs);
    if (!draft || Math.abs(draft.deltaMs) < 8) return;

    const { clip, edge, trackKey } = session;
    const dt = draft.deltaMs;
    const peers = byTrack.get(trackKey) ?? [];

    const patches: { clipId: string; patch: Record<string, number> }[] = [];
    let nextStart = clip.timelineStartMs;
    let nextDur = clipDurationMs(clip);

    if (clip.kind === 'shot') {
      const speed = clip.speed || 1;
      if (edge === 'right') {
        patches.push({
          clipId: clip.id,
          patch: {
            sourceOutMs: Math.round((clip.sourceOutMs ?? 0) + dt * speed),
          },
        });
        nextDur = nextDur + dt;
      } else {
        patches.push({
          clipId: clip.id,
          patch: {
            sourceInMs: Math.max(
              0,
              Math.round((clip.sourceInMs ?? 0) + dt * speed)
            ),
            timelineStartMs: Math.max(0, Math.round(clip.timelineStartMs + dt)),
          },
        });
        nextStart = clip.timelineStartMs + dt;
        nextDur = nextDur - dt;
      }
    } else if (edge === 'right') {
      patches.push({
        clipId: clip.id,
        patch: {
          durationMs: Math.round(nextDur + dt),
          ...(clip.kind === 'resource' &&
          clip.sourceOutMs != null &&
          clip.resourceType !== 'image'
            ? { sourceOutMs: Math.round(clip.sourceOutMs + dt * clip.speed) }
            : {}),
        },
      });
      nextDur = nextDur + dt;
    } else {
      const patch = directorResourceLeftTrimPatch(clip, dt);
      patches.push({ clipId: clip.id, patch });
      nextStart = clip.timelineStartMs + dt;
      nextDur = nextDur - dt;
    }

    if (rippleAppliesTo(trackKey)) {
      const moved: DirectorClip = {
        ...clip,
        timelineStartMs: Math.round(nextStart),
        durationMs: Math.round(nextDur),
        sourceInMs: null,
        sourceOutMs: null,
      };
      for (const update of rippleUpdates(peers, moved)) {
        patches.push({
          clipId: update.clipId,
          patch: { timelineStartMs: update.timelineStartMs },
        });
      }
    }

    void run(() => patchMany(patches));
  };

  /* ---------------- 拖动 clip ---------------- */

  const [dragDraft, setDragDraft] = useState<{
    clipId: string;
    startMs: number;
  } | null>(null);
  const [snapIndicatorMs, setSnapIndicatorMs] = useState<number | null>(null);
  const [reorderMs, setReorderMs] = useState<number | null>(null);
  const dragSessionRef = useRef<{
    clip: DirectorClip;
    trackKey: TimelineTrackKey;
    startX: number;
    originStartMs: number;
    moved: boolean;
  } | null>(null);
  const dragDraftRef = useRef(dragDraft);
  dragDraftRef.current = dragDraft;
  /* 落位读 state 会读到「上一帧」的插入位(pointerup 与最后一次 setState
     之间可能没重渲),重排必须读 ref。 */
  const reorderMsRef = useRef<number | null>(null);

  /*     时候后台还在解码视频,拖动会一顿一顿的。 */
  const gesturing = dragDraft !== null || trimDraft !== null;
  useEffect(() => {
    if (!gesturing) return;
    return holdFrameExtraction();
  }, [gesturing]);

  const beginDrag = (e: React.PointerEvent, clip: DirectorClip) => {
    if (e.button !== 0 || e.ctrlKey || e.metaKey || locked) return;
    const trackKey = trackKeyOf(clip);
    if (!trackKey) return;
    setSelection({ type: 'clip', clipId: clip.id });
    dragSessionRef.current = {
      clip,
      trackKey,
      startX: e.clientX,
      originStartMs: clip.timelineStartMs,
      moved: false,
    };
    capturePointer(e);
  };

  const moveDrag = (e: React.PointerEvent) => {
    const session = dragSessionRef.current;
    if (!session) return;
    const deltaPx = e.clientX - session.startX;
    if (!session.moved && Math.abs(deltaPx) < 3) return;
    session.moved = true;
    const rawStart = Math.max(
      0,
      session.originStartMs + pxToMs(deltaPx, pxPerSec)
    );
    const peers = byTrack.get(session.trackKey) ?? [];

    if (rippleAppliesTo(session.trackKey)) {
      /* 视频轨是**重排**不是自由定位:按「拖过中点」求插入位并画竖线。 */
      const pointerMs = rawStart + clipDurationMs(session.clip) / 2;
      const insertion = reorderInsertionMs(peers, session.clip.id, pointerMs);
      reorderMsRef.current = insertion;
      setReorderMs(insertion);
      setDragDraft({ clipId: session.clip.id, startMs: rawStart });
      return;
    }

    const points = collectSnapPoints(
      timeline.clips,
      playheadMs,
      session.clip.id
    );
    const dur = clipDurationMs(session.clip);
    const snapped = snapStart(rawStart, dur, points, pxPerSec);
    setSnapIndicatorMs(snapped.indicatorMs);
    setDragDraft({ clipId: session.clip.id, startMs: snapped.startMs });
  };

  const endDrag = () => {
    const session = dragSessionRef.current;
    const draft = dragDraftRef.current;
    dragSessionRef.current = null;
    setDragDraft(null);
    setSnapIndicatorMs(null);
    const insertion = reorderMsRef.current;
    reorderMsRef.current = null;
    setReorderMs(null);
    if (!session || !session.moved || !draft) return;

    const peers = byTrack.get(session.trackKey) ?? [];
    const dur = clipDurationMs(session.clip);

    if (rippleAppliesTo(session.trackKey)) {
      if (insertion == null) return;
      const moved: DirectorClip = {
        ...session.clip,
        timelineStartMs: insertion,
      };
      const patches: { clipId: string; patch: Record<string, number> }[] = [
        { clipId: session.clip.id, patch: { timelineStartMs: insertion } },
      ];
      for (const update of rippleUpdates(peers, moved)) {
        patches.push({
          clipId: update.clipId,
          patch: { timelineStartMs: update.timelineStartMs },
        });
      }
      void run(() => patchMany(patches));
      return;
    }

    if (overlapsExisting(peers, session.clip.id, draft.startMs, dur)) return;
    void run(() =>
      timeline.patchClip(session.clip.id, {
        timelineStartMs: Math.round(draft.startMs),
      })
    );
  };

  /* ---------------- 工具条目标(播放头下的镜头) ---------------- */

  /**
   * `pm()`:主视频轨上「播放头正压着(否则第一条)」的 shot clip ——
   * 不选中任何 clip 也能对播放头下的镜头做 Chat to edit / Manual edit。
   */
  const clipUnderPlayhead = previewClip ?? videoClips[0] ?? null;
  const toolbarClip = selected ?? clipUnderPlayhead;
  const toolbarTrackKey = toolbarClip ? trackKeyOf(toolbarClip) : null;

  /**
   * 是一颗单钮(`p_`),选中字幕时**整颗不出现** —— 字幕没有"编辑媒体"的
   * 语义,它的编辑面在右侧属性面板。
   */
  const manualEditShotClip = toolbarClip?.kind === 'shot' ? toolbarClip : null;
  /*     空项目自带一条占位 clip,所以它那颗 `Create Video ⌄` 是亮的;我们不能
     因为没有占位 clip 就整颗不渲染。 */
  const manualEditShot =
    shotById(board, manualEditShotClip?.shotId ?? null) ??
    (toolbarClip === null
      ? (board?.scenes.flatMap((s) => s.shots)[0] ?? null)
      : null);
  const manualEditShotId = manualEditShot?.id ?? null;
  const manualEditVersion = manualEditShot?.versions.find(
    (v) => v.id === manualEditShot.activeVersionId
  );
  const toolbarMedia: TimelineMediaType = mediaTypeOf(manualEditVersion?.type);
  const toolFace = timelineToolFaceFor(toolbarMedia);
  const manualEditMode: 'shot' | 'audio' | 'none' = manualEditShotId
    ? 'shot'
    : toolbarClip?.kind === 'resource'
      ? 'audio'
      : 'none';

  /* ---------------- 动作 ---------------- */

  const videoEndMs = useCallback(
    () =>
      videoClips.length
        ? Math.max(...videoClips.map((c) => clipTimelineEndMs(c)))
        : 0,
    [videoClips]
  );

  const addShotClip = (shot: DirectorShot) => {
    const version = shot.versions.find((v) => v.id === shot.activeVersionId);
    const durMs = Math.round(
      ((version?.resourceMetadata?.duration as number | undefined) ?? 5) * 1000
    );
    void run(async () => {
      const id = await timeline.createClip({
        track: 'video',
        kind: 'shot',
        shotId: shot.id,
        timelineStartMs: videoEndMs(),
        sourceInMs: 0,
        sourceOutMs: durMs,
        speed: 1,
        volume: 1,
      });
      if (id) {
        revealClipIdRef.current = id;
        setSelection({ type: 'clip', clipId: id });
      }
    });
  };

  const addCaption = () =>
    void run(async () => {
      const id = await timeline.createClip({
        track: 'captions',
        kind: 'text',
        text: t('editor.newCaption'),
        durationMs: 3000,
        timelineStartMs: playheadMs,
        speed: 1,
        volume: 1,
        style: DEFAULT_CAPTION_STYLE,
        position: { x: 0.5, y: 0.9 },
      });
      if (id) {
        revealClipIdRef.current = id;
        setSelection({ type: 'clip', clipId: id });
      }
    });

  /**
   * Video 面板」。我们只有 `onInsertShot`(不回 id),所以先记下现有镜头
   */
  const pendingShotIdsRef = useRef<Set<string> | null>(null);
  const addShot = () => {
    const anchor = manualEditShot ?? board?.scenes.at(-1)?.shots.at(-1) ?? null;
    if (!anchor) {
      setToolError('Create a scene first — the board has no shots yet.');
      return;
    }
    pendingShotIdsRef.current = new Set(
      (board?.scenes ?? []).flatMap((s) => s.shots.map((shot) => shot.id))
    );
    onInsertShot(anchor.id, 'after');
  };

  useEffect(() => {
    const known = pendingShotIdsRef.current;
    if (!known || !board) return;
    const fresh = board.scenes
      .flatMap((s) => s.shots)
      .find((shot) => !known.has(shot.id));
    if (!fresh) return;
    pendingShotIdsRef.current = null;
    onShotAction('recreate', fresh.id);
    // onShotAction 每轮重建,挂 board 足够。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [board]);

  const chatToEdit = (clip: DirectorClip | null) => {
    if (!clip) return;
    const mention = buildClipMention(clip, board, timeline.clips);
    playback.pause();
    setSelection({ type: 'clip', clipId: clip.id });
    if (onChatToEdit) {
      onChatToEdit(mention);
      return;
    }
    if (!insertMentionIntoComposer(mention.text)) {
      toast.info(t('editor.chatPanel', { label: mention.label }));
    }
  };

  const runToolEntry = (
    entry: TimelineToolEntry,
    forShotId?: string | null
  ) => {
    const shotId = forShotId ?? manualEditShotId;
    if (entry.disabledReason) return;
    if (entry.upload) {
      if (shotId && onUploadShotMedia) onUploadShotMedia(shotId);
      return;
    }
    if (!entry.action) return;
    if (!shotId) {
      setToolError(t('editor.selectShot'));
      return;
    }
    onShotAction(entry.action, shotId);
  };

  const splitTarget = selected ?? clipUnderPlayhead;
  const canSplitNow = (() => {
    const clip = splitTarget;
    if (!clip || locked) return false;
    if (clip.kind === 'text') return false;
    const speed = clip.speed || 1;
    const start = clip.timelineStartMs;
    const end = clipTimelineEndMs(clip);
    if (playheadMs <= start || playheadMs >= end) return false;
    return (
      (playheadMs - start) * speed >= MIN_CLIP_SPAN_MS &&
      (end - playheadMs) * speed >= MIN_CLIP_SPAN_MS
    );
  })();

  const doSplit = () => {
    const clip = splitTarget;
    if (!clip) {
      toast.info(t('editor.splitMove'));
      return;
    }
    if (clip.kind === 'shot' && !clip.shotId) {
      toast.info(t('editor.splitNoMedia'));
      return;
    }
    if (!canSplitNow) {
      const number = shotNumber(board, clip.shotId);
      toast.info(
        number ? t('editor.splitShot', { number }) : t('editor.splitMove')
      );
      return;
    }
    void run(async () => {
      if (clip.kind === 'filter') {
        const expected = clipEditState(clip);
        const id = `dcl_${crypto.randomUUID()}`;
        const ok = await timeline.editClips?.({
          changes: [
            {
              id: clip.id,
              expected,
              next: {
                ...expected,
                durationMs: Math.round(playheadMs - clip.timelineStartMs),
              },
            },
            {
              id,
              expected: null,
              next: {
                ...expected,
                timelineStartMs: Math.round(playheadMs),
                durationMs: Math.round(clipTimelineEndMs(clip) - playheadMs),
              },
            },
          ],
        });
        if (ok) setSelection({ type: 'clip', clipId: id });
        else toast.error(t('editor.splitFailed'));
        return;
      }
      const id = timeline.splitClip
        ? await timeline.splitClip(clip.id, playheadMs)
        : null;
      if (id) {
        revealClipIdRef.current = id;
        setSelection({ type: 'clip', clipId: id });
      } else {
        toast.error(t('editor.splitFailed'));
      }
    });
  };

  /* 复制/删除按 clip 取参(菜单可以开在非选中片段上)。 */
  const duplicateClip = (clip: DirectorClip | null) => {
    if (!clip) return;
    const track = trackKeyOf(clip) ?? 'video';
    void run(() =>
      timeline.createClip({
        track,
        kind: clip.kind,
        afterClipId: clip.id,
        shotId: clip.shotId ?? undefined,
        resourceUrl: clip.resourceUrl ?? undefined,
        resourceType: (clip.resourceType ?? undefined) as never,
        timelineStartMs: clipTimelineEndMs(clip),
        durationMs: clip.durationMs ?? undefined,
        sourceInMs: clip.sourceInMs ?? undefined,
        sourceOutMs: clip.sourceOutMs ?? undefined,
        speed: clip.speed,
        volume: clip.volume,
        text: clip.text ?? undefined,
        style: clip.style ?? undefined,
        position: clip.position ?? undefined,
      })
    );
  };

  /** Timeline deletion removes only this occurrence; shared storyboard media stays reusable. */
  const deleteClips = (clips: DirectorClip[]) => {
    if (clips.length === 0) return;
    setSelection({ type: 'none' });
    void run(async () => {
      for (const clip of clips) {
        await timeline.deleteClip(clip.id);
      }
    });
  };

  const deleteSelected = () => {
    const clips = timeline.clips.filter((c) => selectedIdSet.has(c.id));
    deleteClips(clips.length ? clips : splitTarget ? [splitTarget] : []);
  };

  const downloadClip = (clip: DirectorClip | null) => {
    if (!clip) return;
    const shot = shotById(board, clip.shotId);
    const url =
      clip.kind === 'shot'
        ? shot?.versions.find((v) => v.id === shot.activeVersionId)?.resourceUrl
        : (clip.resourceUrl ?? undefined);
    if (url) window.open(url, '_blank');
  };

  /* ---------------- Trim video 面板 ---------------- */

  const trimPanelClip = selected ?? clipUnderPlayhead;
  const trimPanelSource = (() => {
    if (!trimPanelClip) return null;
    if (trimPanelClip.kind === 'shot') {
      const shot = shotById(board, trimPanelClip.shotId);
      const active = shot?.versions.find((v) => v.id === shot.activeVersionId);
      const durS = (
        active?.resourceMetadata as { duration?: number } | undefined
      )?.duration;
      const total = durS
        ? Math.round(durS * 1000)
        : (trimPanelClip.sourceOutMs ?? clipDurationMs(trimPanelClip));
      return {
        totalMs: total,
        inMs: trimPanelClip.sourceInMs ?? 0,
        outMs: trimPanelClip.sourceOutMs ?? total,
      };
    }
    const dur = clipDurationMs(trimPanelClip);
    return { totalMs: dur, inMs: 0, outMs: dur };
  })();

  const confirmTrim = (inMs: number, outMs: number) => {
    const clip = trimPanelClip;
    if (!clip) return;
    setTrimPanelOpen(false);
    if (clip.kind === 'shot') {
      void run(() =>
        timeline.patchClip(clip.id, {
          sourceInMs: Math.max(0, Math.round(inMs)),
          sourceOutMs: Math.round(outMs),
        })
      );
      return;
    }
    void run(() =>
      timeline.patchClip(clip.id, {
        durationMs: Math.max(MIN_CLIP_SPAN_MS, Math.round(outMs - inMs)),
        ...(clip.kind === 'resource' && clip.resourceType !== 'image'
          ? {
              sourceInMs: Math.max(
                0,
                Math.round((clip.sourceInMs ?? 0) + inMs * clip.speed)
              ),
              sourceOutMs: Math.round(
                (clip.sourceInMs ?? 0) + outMs * clip.speed
              ),
            }
          : {}),
      })
    );
  };

  const shortcuts = {
    playback,
    applyZoom,
    pxPerSec,
    selectedIds,
    deleteSelected,
    duplicateClip,
    selected,
    playheadMs,
    clips: timeline.clips,
    locked,
    seekTo,
  };
  const shortcutsRef = useRef(shortcuts);
  shortcutsRef.current = shortcuts;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = shortcutsRef.current;
      if (isTypingTarget(e.target)) return;
      const mod = e.metaKey || e.ctrlKey;

      if (e.key === ' ' || e.code === 'Space') {
        e.preventDefault();
        (document.activeElement as HTMLElement | null)?.blur?.();
        s.playback.toggle();
        return;
      }
      if (e.key === 'ArrowRight' && !mod) {
        e.preventDefault();
        s.seekTo(s.playheadMs + Math.round(1000 / 30));
        return;
      }
      if (e.key === 'ArrowLeft' && !mod) {
        e.preventDefault();
        s.seekTo(s.playheadMs - Math.round(1000 / 30));
        return;
      }
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        const el = contentRef.current;
        if (!el) return;
        e.preventDefault();
        el.scrollTop += e.key === 'ArrowUp' ? -60 : 60;
        return;
      }
      if (mod && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        const ids = s.clips.map((c) => c.id);
        setSelection(
          ids.length === 0
            ? { type: 'none' }
            : ids.length === 1
              ? { type: 'clip', clipId: ids[0] }
              : { type: 'multi-clip', clipIds: ids }
        );
        return;
      }
      if (mod && e.key.toLowerCase() === 'd') {
        if (s.locked || !s.selected) return;
        e.preventDefault();
        s.duplicateClip(s.selected);
        return;
      }
      if ((e.key === '=' || e.key === '+') && !mod) {
        e.preventDefault();
        s.applyZoom(s.pxPerSec + 10);
        return;
      }
      if (e.key === '-' && !mod) {
        e.preventDefault();
        s.applyZoom(Math.max(ZOOM_MIN, s.pxPerSec - 10));
        return;
      }
      if (e.key === 'Escape') {
        setSelection({ type: 'none' });
        setMenuAt(null);
        setTrimPanelOpen(false);
        return;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && !mod) {
        if (s.locked || s.selectedIds.length === 0) return;
        e.preventDefault();
        s.deleteSelected();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  /* ---------------- Preview 信号 ---------------- */

  const prevSignalRef = useRef(previewSignal ?? 0);
  useEffect(() => {
    const signal = previewSignal ?? 0;
    if (signal !== prevSignalRef.current) {
      prevSignalRef.current = signal;
      const from = previewStartShotId
        ? (timeline.clips
            .filter(
              (c) =>
                c.shotId === previewStartShotId && trackKeyOf(c) === 'video'
            )
            .sort((a, b) => a.timelineStartMs - b.timelineStartMs)[0]
            ?.timelineStartMs ?? 0)
        : 0;
      setPlayheadMs(from);
      playback.seek(from);
      playback.play();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewSignal]);

  /* ---------------- 音频上传 ---------------- */

  const probeAudioDurationMs = (file: File) =>
    new Promise<number | null>((resolve) => {
      const url = URL.createObjectURL(file);
      const audio = new Audio();
      audio.preload = 'metadata';
      audio.onloadedmetadata = () => {
        URL.revokeObjectURL(url);
        resolve(
          Number.isFinite(audio.duration)
            ? Math.round(audio.duration * 1000)
            : null
        );
      };
      audio.onerror = () => {
        URL.revokeObjectURL(url);
        resolve(null);
      };
      audio.src = url;
    });

  const onAudioPicked = async (file: File | undefined) => {
    if (!file) return;
    setToolError(null);
    await run(async () => {
      /* 音频走 /api/storage/upload-media(字段 file 单数、响应 data.url
         单数)—— /api/assets/upload 的白名单只有图/视频,音频会被静默 skip。 */
      const durationMs = await probeAudioDurationMs(file);
      const form = new FormData();
      form.append('file', file);
      const res = await fetch('/api/storage/upload-media', {
        method: 'POST',
        body: form,
      });
      const payload = (await res.json()) as { data?: { url?: string } };
      const url = payload.data?.url;
      if (!url) {
        setToolError('Audio upload failed — try again.');
        return;
      }
      const created = await timeline.createClip({
        track: uploadTrackRef.current,
        kind: 'resource',
        resourceUrl: url,
        resourceType: 'audio',
        timelineStartMs: 0,
        ...(durationMs ? { durationMs } : {}),
        speed: 1,
        volume: uploadTrackRef.current === 'bgm' ? 0.4 : 1,
      });
      if (!created) setToolError('Could not add the audio clip.');
      else {
        revealClipIdRef.current = created;
        setSelection({ type: 'clip', clipId: created });
      }
    });
  };

  /**
   * 开系统文件框直传一段音频到某条音轨(→ `/api/storage/upload-media` → 落 clip)。
   *
   * 2026-09-07 音频导入批之后,抽屉底栏那颗 Upload **不再直接开它**(改开
   * `ImportAudioPopover`),但这条链**没有退役**,还有三个调用点:
   *   - 工具条 `Add` 主钮(当前轨是音乐/配音时);
   *   - `Add` 分裂菜单里的 Music / Voiceover 两项;
   *   - 空音轨上那颗内联加钮。
   * 另外浮层里那颗 `Upload Audio` 磁贴与「板还没加载完」的兜底路径也回到这里
   * (抽屉的 `onUploadAudio` prop)—— 那是**本地直传**,与「从库里导入」是两件事。
   * 删它之前先数一遍这几处。
   */
  const pickAudio = (track: 'bgm' | 'vo') => {
    uploadTrackRef.current = track;
    audioUploadRef.current?.click();
  };

  /* ---------------- dock 高度可拖 ---------------- */

  const resizeRef = useRef<{ startY: number; startH: number } | null>(null);
  const beginResize = (e: React.PointerEvent) => {
    resizeRef.current = { startY: e.clientY, startH: dockHeight };
    capturePointer(e);
  };
  const moveResize = (e: React.PointerEvent) => {
    const s = resizeRef.current;
    if (!s) return;
    setDockHeight(
      Math.max(180, Math.min(520, s.startH - (e.clientY - s.startY)))
    );
  };
  const endResize = () => {
    resizeRef.current = null;
  };

  /* ---------------- 右键菜单项 ---------------- */

  const menuClip = menuAt
    ? (timeline.clips.find((c) => c.id === menuAt.clipId) ?? null)
    : null;

  const contextEntries = (clip: DirectorClip): TimelineContextMenuEntry[] => {
    const shot = shotById(board, clip.shotId);
    const active = shot?.versions.find((v) => v.id === shot.activeVersionId);
    const entries: TimelineContextMenuEntry[] = [];
    if (clip.kind === 'shot') {
      for (const item of timelineToolsFor(mediaTypeOf(active?.type))) {
        if (item.kind === 'separator') continue;
        const entry: TimelineToolEntry = item;
        const uploadUnavailable = !!item.upload && !onUploadShotMedia;
        entries.push({
          key: item.key,
          label: t(`editor.tools.${item.key}`),
          disabled: !!item.disabledReason || uploadUnavailable || !clip.shotId,
          note: uploadUnavailable
            ? t('editor.uploadFromPanel')
            : item.disabledReason,
          /* 菜单可以开在**非选中**的 clip 上 —— 目标必须传这条自己的
             shotId,读 toolbar 目标会作用到错误的镜头(旧实现踩过)。 */
          onSelect: () => runToolEntry(entry, clip.shotId),
        });
      }
      entries.push({
        key: 'insert-before',
        label: t('editor.insertBefore'),
        separatorBefore: true,
        disabled: !clip.shotId,
        onSelect: () => clip.shotId && onInsertShot(clip.shotId, 'before'),
      });
      entries.push({
        key: 'insert-after',
        label: t('editor.insertAfter'),
        disabled: !clip.shotId,
        onSelect: () => clip.shotId && onInsertShot(clip.shotId, 'after'),
      });
    }
    entries.push({
      key: 'duplicate',
      label: t('editor.duplicate'),
      shortcut: '⌘D',
      separatorBefore: clip.kind !== 'shot',
      onSelect: () => duplicateClip(clip),
    });
    entries.push({
      key: 'delete',
      label: t('editor.delete'),
      shortcut: 'Del',
      destructive: true,
      onSelect: () => deleteClips([clip]),
    });
    if (clip.kind === 'resource') {

      const muted = clip.volume === 0;
      entries.push({
        key: 'mute',
        label: muted ? t('editor.unmute') : t('editor.mute'),
        shortcut: 'M',
        separatorBefore: true,
        onSelect: () =>
          void run(() =>
            timeline.patchClip(clip.id, { volume: muted ? 1 : 0 })
          ),
      });
    }
    return entries;
  };

  /* ---------------- 渲染 ---------------- */

  const minWidth = Math.max(1, contentWidth);
  const zoomSliderValue = zoomToSlider(pxPerSec);

  const clearOnBlank = (e: React.MouseEvent) => {
    const target = e.target as HTMLElement;
    if (
      target.closest(
        'button, a, input, [role], [data-clip-id], [data-track-header], [data-timeline-control], [data-timeline-seek]'
      )
    )
      return;
    setSelection({ type: 'none' });
  };

  const addMenuMode: 'shot' | 'music' | 'voiceover' | 'caption' =
    toolbarTrackKey === 'captions'
      ? 'caption'
      : toolbarTrackKey === 'bgm'
        ? 'music'
        : toolbarTrackKey === 'vo'
          ? 'voiceover'
          : 'shot';

  const addPrimary = () => {
    if (addMenuMode === 'shot') addShot();
    else if (addMenuMode === 'music') pickAudio('bgm');
    else if (addMenuMode === 'voiceover') pickAudio('vo');
    else addCaption();
  };

  const addMenuItems: TimelineSplitMenuItem[] = (
    ['shot', 'music', 'voiceover', 'caption'] as const
  )
    .filter((key) => key !== addMenuMode)
    .map((key) => ({
      key,
      label: t(`editor.${ADD_FACE[key].label}`),
      icon: ADD_FACE[key].icon,
      onSelect: () => {
        if (key === 'shot') addShot();
        else if (key === 'music') pickAudio('bgm');
        else if (key === 'voiceover') pickAudio('vo');
        else addCaption();
      },
    }));

  const toolMenuItems: TimelineSplitMenuItem[] = [];
  {
    const all = timelineToolsFor(toolbarMedia);
    for (let i = 0; i < all.length; i++) {
      const item = all[i];
      if (item.kind === 'separator') continue;
      const entry: TimelineToolEntry = item;
      /* 上传口没接线时置灰带原因 —— 宁可说清楚,也不要一颗点了没反应的钮。 */
      const uploadUnavailable = !!item.upload && !onUploadShotMedia;
      toolMenuItems.push({
        key: item.key,
        label: t(`editor.tools.${item.key}`),
        disabled: !!item.disabledReason || uploadUnavailable,
        note: uploadUnavailable
          ? t('editor.uploadFromPanel')
          : item.disabledReason,
        separatorBefore: all[i - 1]?.kind === 'separator',
        onSelect: () => runToolEntry(entry),
      });
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/*
        默认高),时间轴那块按自然高、可收缩。两块基准之和比容器多出把手那 4px,
        (#477 上线验收差的那 1px)。
      */}
      <div
        ref={column.rowRef}
        className="flex min-h-0 flex-row"
        style={{ flex: `1 1 calc(100% - ${dockHeight}px)` }}
      >
        <div
          className={cn(
            'relative flex min-w-[400px] flex-1 flex-col gap-3 overflow-hidden rounded-2xl bg-black p-3'
          )}
        >
          <div
            className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-[8px] bg-transparent"
            style={{ containerType: 'size' }}
          >
            {/*
            object-contain`,1920×818 下 748×421 = 舞台 772 − 2×12;此前
            写死 `max-w-[720px]`,左右各空 14px)。高度也钳在预览区内:
            舞台矮的时候按高缩、居中,不撑破 `overflow-hidden`。
            真正按 story.timeline.format 走的 canvas 渲染是 editor-stage-14,
            这里只放开宽度上限。
          */}
            {previewPicture ? (
              <div
                ref={previewBoxRef}
                className="relative max-h-full w-full max-w-full overflow-hidden bg-black"
                style={directorCanvasStyle(board?.story.aspectRatio)}
              >
                {previewPicture.mediaType === 'video' ? (
                  // eslint-disable-next-line jsx-a11y/media-has-caption
                  <video
                    key={previewPicture.url}
                    ref={playback.videoRef}
                    crossOrigin="anonymous"
                    src={corsSafeUrl(previewPicture.url)}
                    playsInline
                    preload="auto"
                    onClick={playback.toggle}
                    className="cursor-pointer bg-black"
                    style={directorPictureStyle(
                      visualDraft?.id === previewPicture.clip.id
                        ? visualDraft.visual
                        : directorVisualTransform(previewPicture.clip.style)
                    )}
                  />
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    crossOrigin="anonymous"
                    src={corsSafeUrl(previewPicture.url)}
                    alt=""
                    className="bg-black"
                    style={directorPictureStyle(
                      visualDraft?.id === previewPicture.clip.id
                        ? visualDraft.visual
                        : directorVisualTransform(previewPicture.clip.style)
                    )}
                  />
                )}
                <DirectorFilterPreview
                  clips={timeline.clips}
                  timeMs={
                    totalMs > 0 ? Math.min(playheadMs, totalMs - 1) : playheadMs
                  }
                  container={previewBoxRef}
                  hidden={isTrackOff('filters')}
                  draft={filterDraft}
                  visual={
                    visualDraft?.id === previewPicture.clip.id
                      ? visualDraft.visual
                      : directorVisualTransform(previewPicture.clip.style)
                  }
                />
                {previewCaption?.text && !captionsHidden ? (
                  <DirectorCaptionOverlay
                    caption={previewCaption}
                    aspectRatio={board?.story.aspectRatio}
                  />
                ) : null}
              </div>
            ) : videoClips.length > 0 ||
              timeline.clips.some((c) => c.kind === 'filter') ? (
              <div
                ref={previewBoxRef}
                className="relative max-h-full w-full rounded-[6px] bg-black"
                style={directorCanvasStyle(board?.story.aspectRatio)}
              >
                <DirectorFilterPreview
                  clips={timeline.clips}
                  timeMs={playheadMs}
                  container={previewBoxRef}
                  hidden={isTrackOff('filters')}
                  draft={filterDraft}
                  visual={directorVisualTransform(null)}
                />
                {previewCaption?.text && !captionsHidden ? (
                  <DirectorCaptionOverlay
                    caption={previewCaption}
                    aspectRatio={board?.story.aspectRatio}
                  />
                ) : null}
              </div>
            ) : (

              <DirectorStageEmptyState
                context="timeline"
                className="w-full max-w-[720px] flex-none"
              />
            )}
            {/* 缓冲卡顿:播放引擎已经把这一位算好了(等 <video> 追上播放头)。 */}
            {playback.stalled ? (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <Loader2 size={22} className="animate-spin text-white/70" />
              </div>
            ) : null}
          </div>

          {/* 运输条:时码 (▶/⏸) 总时长 + 右端全屏。整行由 F 簇的公共件出。 */}
          <DirectorStageTransport
            currentMs={playheadMs}
            totalMs={totalMs}
            isPlaying={playback.playing}
            onTogglePlay={playback.toggle}
            isFullscreen={fullscreenOpen}
            onToggleFullscreen={() => setFullscreenOpen((v) => !v)}
          />

          {/*
          全屏 = **站内 90vw 弹层**,不是 requestFullscreen。
          此前那颗钮把预览盒送进浏览器原生全屏:字幕叠层、运输条、快捷键
          全被留在文档流里,退出还要按 Esc(与我们自己的 Esc 取消选择打架)。
        */}
          <DirectorStandalonePreview
            open={fullscreenOpen}
            onOpenChange={setFullscreenOpen}
            board={board}
            clips={timeline.clips}
            storyId={storyId}
          />

          {/* bgm/vo 的隐藏音频元素(连播引擎按窗同步)。 */}
          {audioClips.map((clip) =>
            clip.resourceUrl ? (
              // eslint-disable-next-line jsx-a11y/media-has-caption
              <audio
                key={clip.id}
                ref={playback.audioRef(clip.id)}
                src={clip.resourceUrl}
                preload="auto"
              />
            ) : null
          )}
        </div>

        <div
          role="separator"
          aria-orientation="vertical"
          aria-label={t('editor.resizeAssets')}
          {...column.handleProps}
          className="w-1 shrink-0 cursor-col-resize bg-transparent hover:bg-white/15"
        />

        {/* 右栏真列:选中 clip = 属性面板;未选中 = 素材抽屉。两者共用同一个*/}
        <div
          data-testid="director-asset-column"
          className="flex shrink-0 flex-col"
          style={{ width: assetsCollapsed ? 48 : column.width }}
        >
          <div className="min-h-0 flex-1 overflow-hidden">
            <DirectorEditorAssets
              onCollapse={setAssetsCollapsed}
              board={board}
              timeline={timeline}
              selected={selected}
              locked={locked}
              onAddCaption={addCaption}
              playheadMs={playheadMs}
              onSelectClip={(id) => setSelection({ type: 'clip', clipId: id })}
              details={
                selected?.kind === 'filter' ? (
                  <DirectorFilterControls
                    clip={selected}
                    timeline={timeline}
                    locked={locked}
                    onPreview={(intensity) =>
                      setFilterDraft(
                        intensity === null
                          ? null
                          : { id: selected.id, intensity }
                      )
                    }
                  />
                ) : selected ? (
                  <ClipPropertyPanel
                    key={selected.id}
                    clip={selected}
                    board={board}
                    timeline={timeline}
                    onClose={() => setSelection({ type: 'none' })}
                    onEditShot={onEditShot}
                    locked={locked}
                    onPreview={(visual) =>
                      setVisualDraft(
                        visual ? { id: selected.id, visual } : null
                      )
                    }
                  />
                ) : null
              }
            />
          </div>
        </div>
      </div>

      <div
        role="separator"
        aria-orientation="horizontal"
        onPointerDown={beginResize}
        onPointerMove={moveResize}
        onPointerUp={endResize}
        onPointerCancel={endResize}
        className="h-1 shrink-0 cursor-row-resize bg-transparent hover:bg-white/15"
      />

      <div
        className="flex min-h-0 flex-col overflow-hidden"
        style={{ height: dockHeight }}
      >
        {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions,jsx-a11y/click-events-have-key-events */}
        <div
          data-timeline-drag-boundary="true"
          onClick={clearOnBlank}
          className="flex min-h-0 flex-1 flex-col overflow-clip rounded-[16px] bg-[#101112] bg-gradient-to-b from-[rgba(214,225,255,0.04)] from-25% to-[rgba(214,225,255,0.08)] shadow-[inset_0_1px_0_0_rgba(217,237,254,0.15)]"
        >
          {/* 工具行 + 缩放。 */}
          <div className="shrink-0">
            <div className="flex items-center justify-between px-3 pt-3 pb-1.5">
              <div className="relative flex shrink-0 items-center gap-1">
                <TimelineToolButton
                  icon={MessageSquareText}
                  label={t('editor.chatToEdit')}
                  disabled={!toolbarClip}
                  onClick={() => chatToEdit(toolbarClip)}
                />
                {/* 正脸随状态换文案:空镜头 = `Create Video`,有媒体 =
                    `Manual edit`(DOM 计数双向坐实,见 timeline-tools 注释)。 */}
                {manualEditMode === 'shot' ? (
                  <TimelineSplitButton
                    icon={Pencil}
                    label={
                      toolbarMedia === 'empty'
                        ? t('editor.tools.create-video')
                        : t('editor.manualEdit')
                    }
                    disabled={locked}
                    onPrimary={() => {
                      /* 空镜头没有可裁的东西:正脸是 `Create Video`,主键
                         就该开生成面板;有媒体时才是内联 Trim video 面板
                         (live-recon §C 实拍)。 */
                      if (toolbarMedia === 'empty')
                        runToolEntry(toolFace.entry);
                      else setTrimPanelOpen((v) => !v);
                    }}
                    items={toolMenuItems}
                    testId="timeline-tools-split-button"
                    menuTestId="timeline-tools-dropdown"
                  />
                ) : manualEditMode === 'audio' ? (
                  <TimelineToolButton
                    icon={Pencil}
                    label={t('editor.manualEdit')}
                    disabled={locked}
                    onClick={() => setTrimPanelOpen((v) => !v)}
                  />
                ) : null}
                <TimelineToolDivider />
                <TimelineSplitButton
                  icon={ADD_FACE[addMenuMode].icon}
                  label={t(`editor.${ADD_FACE[addMenuMode].label}`)}
                  disabled={busy || locked}
                  onPrimary={addPrimary}
                  items={addMenuItems}
                  testId="timeline-add-split-button"
                  menuTestId="timeline-add-dropdown"
                />
                {selection.type !== 'none' || canSplitNow ? (
                  <>
                    <TimelineToolDivider />
                    <TimelineIconButton
                      icon={Scissors}
                      label={t('editor.split')}
                      disabled={locked}
                      onClick={doSplit}
                    />
                  </>
                ) : null}
                {selected ? (
                  <>
                    <TimelineIconButton
                      icon={Copy}
                      label={t('editor.duplicate')}
                      disabled={busy || locked}
                      onClick={() => duplicateClip(selected)}
                    />
                    {selected.kind !== 'text' && selected.kind !== 'filter' ? (
                      <TimelineIconButton
                        icon={Download}
                        label={t('editor.download')}
                        onClick={() => downloadClip(selected)}
                      />
                    ) : null}
                    <TimelineIconButton
                      icon={Trash2}
                      label={t('editor.delete')}
                      disabled={busy || locked}
                      onClick={deleteSelected}
                    />
                  </>
                ) : null}
                {trimPanelOpen && trimPanelSource ? (
                  <TimelineTrimPanel
                    totalMs={trimPanelSource.totalMs}
                    initialInMs={trimPanelSource.inMs}
                    initialOutMs={trimPanelSource.outMs}
                    busy={busy}
                    onCancel={() => setTrimPanelOpen(false)}
                    onConfirm={confirmTrim}
                  />
                ) : null}
                {toolError ? (
                  <span className="ml-1 text-[12px] text-[#ff7a8a]">
                    {toolError}
                  </span>
                ) : null}
              </div>
              <div
                className="flex items-center gap-3 px-2"
                data-timeline-control=""
              >
                <button
                  type="button"
                  aria-label={t('editor.zoomOut')}
                  onClick={() => applyZoom(pxPerSec / ZOOM_BUTTON_FACTOR)}
                  className="flex h-4 w-4 cursor-pointer items-center justify-center rounded text-[#8a9095] hover:bg-white/[0.06] hover:text-white"
                >
                  <ZoomOut size={14} />
                </button>
                <TimelineZoomSlider
                  value={zoomSliderValue}
                  onValueChange={(v) => applyZoom(sliderToZoom(v))}
                />
                <button
                  type="button"
                  aria-label={t('editor.zoomIn')}
                  onClick={() => applyZoom(pxPerSec * ZOOM_BUTTON_FACTOR)}
                  className="flex h-4 w-4 cursor-pointer items-center justify-center rounded text-[#8a9095] hover:bg-white/[0.06] hover:text-white"
                >
                  <ZoomIn size={14} />
                </button>
              </div>
            </div>
          </div>

          {/* gutter 列 + 内容区。 */}
          <div className="flex min-h-0 flex-1 overflow-hidden">
            <div className="flex shrink-0 flex-col" style={{ width: 44 }}>
              <div className="shrink-0" style={{ height: RULER_HEIGHT }} />
              <div className="flex-1 overflow-hidden pl-3">
                <div
                  className="flex flex-col gap-2 pt-2"
                  style={{ transform: `translateY(${-scrollTop}px)` }}
                >
                  {tracks.map((track) => {
                    const off = isTrackOff(track.key);
                    const isText =
                      track.type === 'text' || track.type === 'filter';
                    const Icon = isText
                      ? off
                        ? EyeOff
                        : Eye
                      : off
                        ? VolumeX
                        : Volume2;
                    return (
                      <div
                        key={track.id}
                        data-track-header=""
                        role="presentation"
                        onClick={() =>
                          setSelection({ type: 'track', trackId: track.id })
                        }
                        className="flex shrink-0 cursor-pointer items-center justify-start"
                        style={{ height: track.height, width: 32 }}
                      >
                        <button
                          type="button"
                          aria-label={
                            isText
                              ? off
                                ? t('editor.showTrack')
                                : t('editor.hideTrack')
                              : off
                                ? t('editor.unmuteTrack')
                                : t('editor.muteTrack')
                          }
                          aria-pressed={off}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleTrackOff(track);
                          }}
                          className="group/toggle relative flex size-6 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-full text-white transition-opacity duration-150 ease-out hover:bg-white/[0.08] hover:shadow-[inset_0_1px_0_0_rgba(217,237,254,0.15)] focus-visible:outline-none"
                        >
                          <Icon className="relative size-3" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            <div
              ref={contentRef}
              id="timeline-content-area"
              onScroll={(e) => {
                setScrollLeft(e.currentTarget.scrollLeft);
                setScrollTop(e.currentTarget.scrollTop);
              }}
              className="relative flex flex-1 flex-col overflow-auto pr-3 pb-3"
              style={{ paddingLeft: TIMELINE_LEAD_PX }}
            >
              <div
                className="sticky top-0 z-10 flex"
                style={{ minWidth }}
                onPointerMove={moveScrub}
                onPointerUp={endScrub}
                onPointerCancel={endScrub}
              >
                <div className="flex-1 overflow-hidden">
                  <TimelineRuler
                    pxPerSec={pxPerSec}
                    widthPx={minWidth}
                    onSeekPointerDown={beginScrub}
                  />
                </div>
              </div>

              <div
                className="relative flex flex-col gap-2 pt-2"
                style={{ minWidth }}
                onPointerMove={(e) => {
                  moveTrim(e);
                  moveDrag(e);
                }}
                onPointerUp={() => {
                  endTrim();
                  endDrag();
                }}
                onPointerCancel={() => {
                  endTrim();
                  endDrag();
                }}
              >
                {/* 吸附指示线。 */}
                {snapIndicatorMs != null ? (
                  <div
                    className="pointer-events-none absolute top-0 z-20 h-full w-0.5 rounded-full bg-[#ff40cf]"
                    style={{ left: msToPx(snapIndicatorMs, pxPerSec) }}
                  />
                ) : null}
                {/* 重排插入指示线。 */}
                {reorderMs != null ? (
                  <div
                    className="pointer-events-none absolute top-0 z-20 h-full w-0.5 rounded-full bg-[#ff40cf]"
                    style={{ left: msToPx(reorderMs, pxPerSec) }}
                  />
                ) : null}

                {tracks.map((track) => {
                  const clips = byTrack.get(track.key) ?? [];
                  const accent = TRACK_ACCENT[track.key];
                  const trackSelected =
                    selection.type === 'track' &&
                    selection.trackId === track.id;
                  return (
                    <div
                      key={track.id}
                      data-track-id={track.id}
                      data-track-type={track.type}
                      data-track-subtype={track.subtype}
                      className={`relative shrink-0 ${trackSelected ? 'bg-white/[0.03]' : ''}`}
                      style={{
                        height: track.height,
                        width: minWidth,
                        overflow: 'clip',
                        overflowClipMargin: TIMELINE_LEAD_PX,
                      }}
                    >
                      {clips.map((clip, clipIndex) => {
                        /* 拖拽/裁剪中的本地预览几何(松手才提交)。 */
                        let startMs = clip.timelineStartMs;
                        let durMs = clipDurationMs(clip);
                        if (trimDraft?.clipId === clip.id) {
                          if (trimDraft.edge === 'right') {
                            durMs += trimDraft.deltaMs;
                          } else {
                            startMs += trimDraft.deltaMs;
                            durMs -= trimDraft.deltaMs;
                          }
                        }
                        if (dragDraft?.clipId === clip.id) {
                          startMs = dragDraft.startMs;
                        }
                        const left = msToPx(startMs, pxPerSec);
                        const width = Math.max(4, msToPx(durMs, pxPerSec));
                        /* 虚拟化:视口 ±400px 之外不渲染。 */
                        if (
                          left + width < scrollLeft - OVERSCAN_PX ||
                          left > scrollLeft + viewportW + OVERSCAN_PX
                        ) {
                          return null;
                        }
                        const innerWidth = Math.max(4, width - 2 * CLIP_PAD);
                        const isSel = selectedIdSet.has(clip.id);
                        const shot = shotById(board, clip.shotId);
                        const activeVer = shot?.versions.find(
                          (v) => v.id === shot.activeVersionId
                        );
                        const dragging = dragDraft?.clipId === clip.id;
                        return (
                          <div
                            key={clip.id}
                            role="button"
                            tabIndex={0}
                            data-clip-id={clip.id}
                            {...(clip.shotId
                              ? { 'data-shot-id': clip.shotId }
                              : {})}
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelection((cur) =>
                                e.ctrlKey || e.metaKey
                                  ? toggleSelection(cur, clip.id)
                                  : { type: 'clip', clipId: clip.id }
                              );
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                setSelection({ type: 'clip', clipId: clip.id });
                              }
                            }}
                            onPointerDown={(e) => beginDrag(e, clip)}
                            onContextMenu={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              setSelection({ type: 'clip', clipId: clip.id });
                              if (!locked)
                                setMenuAt({
                                  x: e.clientX,
                                  y: e.clientY,
                                  clipId: clip.id,
                                });
                            }}
                            className={`group/clip absolute top-0 flex items-center select-none ${
                              locked ? 'cursor-pointer' : 'cursor-grab'
                            }`}
                            style={{
                              left: Math.max(-TIMELINE_LEAD_PX, left),
                              width,
                              height: track.type === 'filter' ? 36 : '100%',
                              top: track.type === 'filter' ? clipIndex * 44 : 0,
                              opacity: dragging ? 0.7 : 1,
                              zIndex: dragging ? 10 : isSel ? 5 : undefined,
                            }}
                          >
                            {track.type === 'video' ? (
                              <TimelineShotClipBody
                                widthPx={innerWidth}
                                trackHeightPx={track.height}
                                posterUrl={
                                  shot ? shotThumbUrl(shot, 256) : null
                                }
                                videoUrl={
                                  activeVer?.type === 'video'
                                    ? activeVer.resourceUrl
                                    : null
                                }
                                pxPerSec={pxPerSec}
                                sourceInMs={clip.sourceInMs}
                                speed={clip.speed}
                                label={shotNumber(board, clip.shotId)}
                                isVideo={activeVer?.type === 'video'}
                                isGenerating={
                                  !!clip.shotId &&
                                  !!generatingShotIds?.includes(clip.shotId)
                                }
                                isFailed={false}
                                isSelected={isSel}
                                showMore={!locked && !!shot}
                                onMoreClick={(e) => {
                                  e.stopPropagation();
                                  setSelection({
                                    type: 'clip',
                                    clipId: clip.id,
                                  });
                                  setMenuAt({
                                    x: e.clientX,
                                    y: e.clientY,
                                    clipId: clip.id,
                                  });
                                }}
                              />
                            ) : (
                              <div
                                className="absolute overflow-hidden rounded-md"
                                style={{
                                  left: CLIP_PAD,
                                  height: '100%',
                                  width: innerWidth,
                                }}
                              >
                                <TimelineChipClip
                                  kind={
                                    track.key as
                                      | 'bgm'
                                      | 'vo'
                                      | 'captions'
                                      | 'filters'
                                  }
                                  selected={isSel}
                                  widthPx={innerWidth}
                                  text={clip.text}
                                  audioUrl={clip.resourceUrl}
                                  sourceInMs={clip.sourceInMs}
                                  sourceOutMs={clip.sourceOutMs}
                                />
                              </div>
                            )}
                            <TimelineClipFrame
                              selected={isSel}
                              widthPx={width}
                              accentColor={
                                track.type === 'filter' ? '#ffffff' : accent
                              }
                              trimmingEdge={
                                trimDraft?.clipId === clip.id
                                  ? trimDraft.edge
                                  : null
                              }
                              onTrimPointerDown={
                                locked
                                  ? undefined
                                  : (e, edge) => beginTrim(e, clip, edge)
                              }
                            />
                          </div>
                        );
                      })}

                      {track.isMain && !locked ? (
                        <TimelineAddButton
                          kind="shot"
                          height={track.height}
                          disabled={busy}
                          onClick={addShot}
                          className="absolute top-0"
                          style={{
                            left:
                              msToPx(videoEndMs(), pxPerSec) + (7 - CLIP_PAD),
                          }}
                        />
                      ) : null}

                      {/* 空轨内联加钮:只有音乐/配音两条 —— `Add Caption`*/}
                      {!track.isMain &&
                      track.type === 'audio' &&
                      clips.length === 0 &&
                      !locked ? (
                        <TimelineAddButton
                          kind={track.subtype === 'bgm' ? 'music' : 'voiceover'}
                          height={20}
                          disabled={busy}
                          onClick={() =>
                            pickAudio(track.subtype === 'bgm' ? 'bgm' : 'vo')
                          }
                          className="absolute top-1/2 left-1 z-10 -translate-y-1/2"
                        />
                      ) : null}
                    </div>
                  );
                })}
              </div>

              {/* 播放头:把手 + 竖杆都可拖(9px 命中区、2px 可见线)。 */}
              <div
                className="pointer-events-none absolute top-0 z-40"
                style={{
                  left: TIMELINE_LEAD_PX + msToPx(playheadMs, pxPerSec),
                  height: RULER_HEIGHT + areaHeight + TRACK_GAP_PX,
                }}
              >
                <svg
                  className="pointer-events-auto absolute -translate-x-1/2 cursor-col-resize"
                  data-timeline-seek=""
                  width={9}
                  height={13}
                  viewBox="0 0 9 13"
                  style={{ top: Math.max(0, RULER_HEIGHT - 13 - 2), left: 0 }}
                  onPointerDown={beginScrub}
                  onPointerMove={moveScrub}
                  onPointerUp={endScrub}
                >
                  <path
                    d="M 1.5 0 H 7.5 A 1.5 1.5 0 0 1 9 1.5 V 7 L 4.5 13 L 0 7 V 1.5 A 1.5 1.5 0 0 1 1.5 0 Z"
                    fill={PLAYHEAD_COLOR}
                  />
                </svg>
                <div
                  role="presentation"
                  className="pointer-events-auto absolute -translate-x-1/2 cursor-col-resize"
                  style={{
                    top: RULER_HEIGHT,
                    left: 0,
                    width: 9,
                    height: areaHeight + TRACK_GAP_PX,
                  }}
                  onPointerDown={(e) => {
                    /* 竖杆压在裁剪把手上面:先把事件让给底下的
                       `[data-trim-edge]`,不然选中的 clip 裁不动。 */
                    const under = document
                      .elementsFromPoint(e.clientX, e.clientY)
                      .find(
                        (el) =>
                          el !== e.currentTarget &&
                          (el as HTMLElement).dataset?.trimEdge
                      );
                    if (under) {
                      (under as HTMLElement).dispatchEvent(
                        new PointerEvent('pointerdown', {
                          bubbles: true,
                          clientX: e.clientX,
                          clientY: e.clientY,
                          pointerId: e.pointerId,
                        })
                      );
                      return;
                    }
                    beginScrub(e);
                  }}
                  onPointerMove={moveScrub}
                  onPointerUp={endScrub}
                >
                  <div
                    className="mx-auto h-full"
                    style={{ width: 2, backgroundColor: PLAYHEAD_COLOR }}
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {menuAt && menuClip ? (
        <TimelineClipContextMenu
          x={menuAt.x}
          y={menuAt.y}
          entries={contextEntries(menuClip)}
          onClose={() => setMenuAt(null)}
        />
      ) : null}

      <input
        ref={audioUploadRef}
        type="file"
        accept="audio/mpeg,audio/wav,audio/mp4,audio/aac,audio/ogg"
        className="hidden"
        onChange={(e) => {
          void onAudioPicked(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 属性面板(§10 三形态)。                                            */
/* ------------------------------------------------------------------ */

const FONT_FAMILIES = ['Inter', 'Georgia', 'Courier New', 'Arial Black'];
const FONT_SIZES = [16, 20, 24, 28, 32, 40];
const FONT_WEIGHTS = ['Regular', 'Medium', 'Bold'];

function ClipPropertyPanel({
  clip,
  board,
  timeline,
  onClose,
  onEditShot,
  onPreview,
  locked,
}: {
  clip: DirectorClip;
  board: DirectorBoard | null;
  timeline: DirectorTimelineApi;
  onClose: () => void;
  onEditShot: (shotId: string) => void;
  onPreview: (visual: DirectorVisualTransform | null) => void;
  locked?: boolean;
}) {
  const t = useDirectorStudioT();
  const [speedPct, setSpeedPct] = useState(Math.round(clip.speed * 100));
  const [colorHex, setColorHex] = useState(
    (clip.style?.color as string) ?? '#FFFFFF'
  );
  const commitSpeed = () => {
    if (clip.resourceType === 'image') return;
    if (speedPct !== Math.round(clip.speed * 100)) {
      const patch = directorClipSpeedPatch(clip, speedPct / 100);
      if (!patch) {
        toast.error(t('editor.durationUnavailable'));
        return;
      }
      void timeline.patchClip(clip.id, patch);
    }
  };
  const commitColor = () => {
    if (colorHex !== ((clip.style?.color as string) ?? '#FFFFFF')) {
      void timeline.patchClip(clip.id, {
        style: { ...clip.style, color: colorHex },
      });
    }
  };
  const shot = shotById(board, clip.shotId);
  const trackKey = trackKeyOf(clip);
  const title =
    clip.kind === 'text'
      ? t('editor.caption')
      : clip.kind === 'resource'
        ? trackKey === 'bgm'
          ? t('editor.music')
          : t('editor.voiceover')
        : t('editor.shotNumber', {
            number: shotNumber(board, clip.shotId) ?? '',
          }).trim();

  const label = 'text-[11px] font-bold text-[#8a9095]';
  const selectCls =
    'mt-1 h-8 w-full cursor-pointer rounded-[8px] border border-white/10 bg-[#090a0a] px-2 text-[12px] text-white outline-none';

  return (
    <div
      className={cn(
        'relative flex h-full flex-col overflow-y-auto p-4',
        'bg-transparent'
      )}
    >
      {clip.kind === 'text' ? (
        <div className="flex items-center justify-between">
          <p className="text-[13px] font-semibold text-white">{title}</p>
          <button
            type="button"
            aria-label={t('editor.closePanel')}
            onClick={onClose}
            className="flex size-7 cursor-pointer items-center justify-center rounded-full text-[#8a9095] hover:bg-white/[0.06] hover:text-white"
          >
            ×
          </button>
        </div>
      ) : null}

      {clip.kind === 'text' ? (
        <div className="mt-3 space-y-3">
          <textarea
            defaultValue={clip.text ?? ''}
            rows={3}
            onBlur={(e) => {
              const value = e.target.value.trim();
              if (value && value !== clip.text) {
                void timeline.patchClip(clip.id, { text: value });
              }
            }}
            className="w-full resize-none rounded-[10px] border border-white/10 bg-[#090a0a] px-3 py-2 text-[12px] leading-relaxed text-white outline-none"
          />
          <p className="text-[12px] font-semibold text-white">
            {t('editor.textSettings')}
          </p>
          <div>
            <p className={label}>{t('editor.fontFamily')}</p>
            <select
              value={(clip.style?.fontFamily as string) ?? 'Inter'}
              onChange={(e) =>
                void timeline.patchClip(clip.id, {
                  style: { ...clip.style, fontFamily: e.target.value },
                })
              }
              className={selectCls}
            >
              {FONT_FAMILIES.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          </div>
          <div>
            <p className={label}>{t('editor.fontSize')}</p>
            <select
              value={(clip.style?.fontSize as number) ?? 24}
              onChange={(e) =>
                void timeline.patchClip(clip.id, {
                  style: { ...clip.style, fontSize: Number(e.target.value) },
                })
              }
              className={selectCls}
            >
              {FONT_SIZES.map((s) => (
                <option key={s} value={s}>
                  {s}px
                </option>
              ))}
            </select>
          </div>
          <div>
            <p className={label}>{t('editor.fontWeight')}</p>
            <select
              value={(clip.style?.fontWeight as string) ?? 'Regular'}
              onChange={(e) =>
                void timeline.patchClip(clip.id, {
                  style: { ...clip.style, fontWeight: e.target.value },
                })
              }
              className={selectCls}
            >
              {FONT_WEIGHTS.map((w) => (
                <option key={w} value={w}>
                  {w}
                </option>
              ))}
            </select>
          </div>
          <div>
            <p className={label}>{t('editor.fontColor')}</p>
            <div className="mt-1 flex items-center gap-2">
              <input
                type="color"
                value={colorHex}
                onChange={(e) => setColorHex(e.target.value)}
                onBlur={commitColor}
                className="size-7 cursor-pointer rounded border border-white/10 bg-transparent"
                aria-label={t('editor.fontColor')}
              />
              <span className="text-[12px] text-[#c8cbd0]">
                {colorHex.replace('#', '').toUpperCase()}
              </span>
            </div>
          </div>
          <label className="flex cursor-pointer items-center justify-between text-[12px] text-[#c8cbd0]">
            {t('editor.applyCaptions')}
            <input
              type="checkbox"
              onChange={(e) => {
                if (!e.target.checked || !clip.style) return;
                e.target.checked = false;
                const style = clip.style;
                void (async () => {
                  const peers = timeline.clips.filter(
                    (c) => c.kind === 'text' && c.id !== clip.id
                  );
                  for (const peer of peers) {
                    await timeline.patchClip(peer.id, { style });
                  }
                })();
              }}
              className="size-3.5 accent-[#FF24C5]"
            />
          </label>
        </div>
      ) : (
        <div className="mt-3 space-y-4">
          <p className="text-xs text-[#999]">{t('editor.assetPanel.name')}</p>
          <p className="text-xs break-all text-white">
            {
              (
                resolveDirectorPictureClip(board, clip)?.url ??
                clip.resourceUrl ??
                title
              )
                .split('/')
                .pop()
                ?.split('?')[0]
            }
          </p>
          <p className="text-xs text-[#999]">{t('editor.assetPanel.other')}</p>
          <DirectorTransformControls
            clip={clip}
            timeline={timeline}
            onPreview={onPreview}
            locked={locked}
          />
          <div>
            <p className={label}>{t('editor.speed')}</p>
            <div className="mt-1 flex items-center gap-2">
              <input
                type="range"
                min={25}
                max={400}
                value={speedPct}
                onChange={(e) => setSpeedPct(Number(e.target.value))}
                onMouseUp={commitSpeed}
                onTouchEnd={commitSpeed}
                onKeyUp={commitSpeed}
                onBlur={commitSpeed}
                className="flex-1 accent-[#FF24C5]"
                aria-label={t('editor.clipSpeed')}
                disabled={clip.resourceType === 'image'}
              />
              <span className="w-12 text-right text-[12px] text-[#c8cbd0]">
                {(speedPct / 100).toFixed(2)}x
              </span>
            </div>
          </div>
          {clip.kind === 'shot' && clip.shotId && shot ? (
            <div className="mt-auto flex gap-1.5 pt-2">
              <button
                type="button"
                onClick={() => onEditShot(clip.shotId!)}
                className="flex h-9 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-[8px] bg-white/[0.08] text-[12px] font-medium text-white hover:bg-white/[0.12]"
              >
                <Pencil size={12} /> {t('editor.edit')}
              </button>
              <button
                type="button"
                disabled
                title={t('editor.comingSoon')}
                className="flex h-9 flex-1 items-center justify-center gap-1.5 rounded-[8px] bg-white/[0.04] text-[12px] font-medium text-[#696e77]"
              >
                {t('editor.history')}
              </button>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
