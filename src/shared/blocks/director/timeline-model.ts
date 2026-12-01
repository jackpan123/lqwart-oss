/**
 * - 轨道行 `style="height: 56px; width: 1800px; overflow: clip;
 *   overflow-clip-margin: 8px"`(video)与 `height: 24px`(bgm/vo/text);
 * - 内容容器 `id="timeline-content-area" style="padding-left: 8px"`;
 * - clip 外层 `left: 0px; width: 1500px`(30s × 50px/s),内层 `left: 2px;
 *   width: 1496px`(左右各内缩 CLIP_PAD=2);
 * - 播放头容器 `left: 8px; height: 186px` = 四轨 152 + 8 + 标尺 26。
 *
 * 轨道**不建表**(schema 注释:`track_id = {storyId}:{name}`),所以这里
 * 是 `story.timeline.tracks` 数据驱动的,我们至少把形状对齐,将来建表时
 * 只换数据源不动渲染。
 */
import {
  DIRECTOR_TRACK_NAMES,
  directorTrackId,
  type DirectorClip,
  type DirectorTrackName,
} from '@/shared/contracts/director';
import { directorClipDurationMs } from '@/shared/lib/director-timeline-timing';


/** 内容区左侧起跑线:0 秒不贴死容器边,选中框往外扩也不被裁。 */
export const TIMELINE_LEAD_PX = 8;
/** clip 内层左右各内缩 2px(轨上相邻 clip 之间那条缝)。 */
export const CLIP_PAD = 2;
/** 派生:`fI = 7 - CLIP_PAD`,轨尾加钮与选中框外扩都用它。 */
export const CLIP_EDGE_INSET = 7 - CLIP_PAD;
/** 标尺高(DOM: `style="height: 26px"`,gutter 顶部占位同值)。 */
export const RULER_HEIGHT = 26;
/** 轨间距 `gap-2`。 */
export const TRACK_GAP_PX = 8;
export const MIN_CLIP_SPAN_MS = 100;
/** 吸附阈值(px,`pZ(...,i=8)`)。 */
export const SNAP_THRESHOLD_PX = 8;
/** 导出恒 30fps,标尺的亚秒标签与帧步进都按它算。 */
export const TIMELINE_FPS = 30;


export const ZOOM_MIN = 10;
export const ZOOM_MAX = 500;
/** store 默认 `timeline:{zoomLevel:50,...}`;DOM 里滑杆 aria-valuenow=41.14
 *  ⇒ `10 * 50 ** 0.4114 ≈ 50`,双向印证。 */
export const ZOOM_DEFAULT = 50;
/** 两侧钮是乘法缩放 `u(1.3)` / `u(1/1.3)`。 */
export const ZOOM_BUTTON_FACTOR = 1.3;

export const clampZoom = (z: number) =>
  Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, z));

/** 滑杆位置 ⇄ 像素每秒的对数映射(`100*Math.log(z/10)/Math.log(50)`)。 */
export const zoomToSlider = (z: number) =>
  (100 * Math.log(clampZoom(z) / ZOOM_MIN)) / Math.log(ZOOM_MAX / ZOOM_MIN);
export const sliderToZoom = (v: number) =>
  ZOOM_MIN * (ZOOM_MAX / ZOOM_MIN) ** (v / 100);


export const PLAYHEAD_COLOR = '#FF24C5';

/**
 * 轨道 accent。DOM 计数交叉验证:`b5e555`×18(9 张字幕卡 × 底色+hover)、
 * `9991f2`×8、`f2eee5`×2、`ff40cf`×2(镜头轨加钮的 hover/active)。
 */
export const TRACK_ACCENT: Record<DirectorTrackName, string> = {
  video: '#ff40cf',
  bgm: '#9991f2',
  vo: '#f2eee5',
  captions: '#b5e555',
  filters: '#e660bf',
};

/** 芯片型 clip(音乐/配音/字幕)的顶部内高光,底色不同透明度也不同。 */
export const CHIP_INSET_SHADOW: Record<
  'bgm' | 'vo' | 'captions' | 'filters',
  string
> = {
  filters: '',
  bgm: 'shadow-[inset_0_1px_0_0_rgba(255,255,255,0.2)]',
  vo: 'shadow-[inset_0_1px_0_0_rgba(255,255,255,0.2)]',
  captions: 'shadow-[inset_0_1px_0_0_rgba(255,255,255,0.25)]',
};

export const CHIP_HOVER_SHADOW: Record<
  'bgm' | 'vo' | 'captions' | 'filters',
  string
> = {
  filters: '',
  bgm: 'group-hover/clip:shadow-[inset_0_0_0_1.5px_#9991f2,inset_0_0_0_4.5px_var(--color-background-container-panel-base),inset_0_1px_0_0_rgba(255,255,255,0.2)]',
  vo: 'group-hover/clip:shadow-[inset_0_0_0_1.5px_#f2eee5,inset_0_0_0_4.5px_var(--color-background-container-panel-base),inset_0_1px_0_0_rgba(255,255,255,0.2)]',
  captions:
    'group-hover/clip:shadow-[inset_0_0_0_1.5px_#b5e555,inset_0_0_0_4.5px_var(--color-background-container-panel-base),inset_0_1px_0_0_rgba(255,255,255,0.25)]',
};

/** 芯片前景色:未选中 `rgba(0,0,0,0.95)`,选中翻成轨道 accent(底色变暗)。 */
export const CHIP_FOREGROUND = 'rgba(0, 0, 0, 0.95)';

/* ---------------- 轨道模型 ---------------- */

export type TimelineTrackKey = DirectorTrackName;

export interface TimelineTrack {
  /** `{storyId}:{key}`,与 clip.trackId 同构。 */
  id: string;
  key: TimelineTrackKey;
  type: 'video' | 'audio' | 'text' | 'filter';
  subtype?: 'bgm' | 'vo';
  name: string;
  height: number;
  isMain: boolean;
  sortOrder: number;
}

/** `function f$(e){return"video"===e?56:24}` —— 只有主视频轨是 56。 */
export function trackHeight(type: TimelineTrack['type']): number {
  return type === 'video' ? 56 : 24;
}

/**
 * `director_timeline_track` 只存每轨的**开关**(muted / hidden),而且是
 * 懒建行 —— 所以这里不用改成按库里的行来生成,合并在消费方做。
 */
export function timelineTracks(storyId: string): TimelineTrack[] {
  return [
    {
      id: directorTrackId(storyId, 'filters'),
      key: 'filters',
      type: 'filter',
      name: 'Filters',
      height: 36,
      isMain: false,
      sortOrder: -1,
    },
    {
      id: directorTrackId(storyId, 'video'),
      key: 'video',
      type: 'video',
      name: 'Video',
      height: trackHeight('video'),
      isMain: true,
      sortOrder: 0,
    },
    {
      id: directorTrackId(storyId, 'bgm'),
      key: 'bgm',
      type: 'audio',
      subtype: 'bgm',
      name: 'Music',
      height: trackHeight('audio'),
      isMain: false,
      sortOrder: 1,
    },
    {
      id: directorTrackId(storyId, 'vo'),
      key: 'vo',
      type: 'audio',
      subtype: 'vo',
      name: 'Voiceover',
      height: trackHeight('audio'),
      isMain: false,
      sortOrder: 2,
    },
    {
      id: directorTrackId(storyId, 'captions'),
      key: 'captions',
      type: 'text',
      name: 'Captions',
      height: trackHeight('text'),
      isMain: false,
      sortOrder: 3,
    },
  ];
}

export function trackAreaHeight(tracks: TimelineTrack[]): number {
  return tracks.reduce(
    (sum, t, i) => sum + t.height + (i > 0 ? TRACK_GAP_PX : 0),
    0
  );
}

const TRACK_KEYS = new Set<string>(DIRECTOR_TRACK_NAMES);

/**
 * clip 归哪条轨。
 *
 * **只认 trackId 的后缀,不做 `trackId === {storyId}:{key}` 全等比较。**
 * 全等比较把渲染绑死在「板对象报出来的 storyId」上:board 还没回来、或
 * 板与 clips 两条数据环 storyId 不一致时,clip 明明在库里却一条都画不出来
 * (线上 J-4:字幕在右侧 Caption tab 里看得见,时间轴第 4 轨全白)。后缀
 * 是 clip 自己带的,不依赖任何外部状态。
 *
 * 后缀不认识(历史脏数据/将来多轨)再按 kind 兜底,保证「库里有 = 画得出」。
 */
export function trackKeyOf(clip: DirectorClip): TimelineTrackKey | null {
  const suffix = clip.trackId.split(':').pop() ?? '';
  if (TRACK_KEYS.has(suffix)) return suffix as TimelineTrackKey;
  if (clip.kind === 'shot') return 'video';
  if (clip.kind === 'text') return 'captions';
  if (clip.kind === 'resource') return 'bgm';
  return null;
}

/** 按轨分组(空轨也给空数组,渲染层不必判 undefined)。 */
export function groupClipsByTrack(
  clips: DirectorClip[]
): Map<TimelineTrackKey, DirectorClip[]> {
  const map = new Map<TimelineTrackKey, DirectorClip[]>();
  for (const key of DIRECTOR_TRACK_NAMES) map.set(key, []);
  for (const clip of clips) {
    const key = trackKeyOf(clip);
    if (!key) continue;
    map.get(key)!.push(clip);
  }
  for (const list of map.values()) {
    list.sort((a, b) => a.timelineStartMs - b.timelineStartMs);
  }
  return map;
}

/* ---------------- clip 几何 ---------------- */

export function clipDurationMs(clip: DirectorClip): number {
  return Math.max(MIN_CLIP_SPAN_MS, directorClipDurationMs(clip));
}

export function clipTimelineEndMs(clip: DirectorClip): number {
  return clip.timelineStartMs + clipDurationMs(clip);
}

/** 毫秒 → 像素(不含 lead;lead 由容器 padding 提供)。 */
export const msToPx = (ms: number, pxPerSec: number) => (ms / 1000) * pxPerSec;
export const pxToMs = (px: number, pxPerSec: number) => (px / pxPerSec) * 1000;

/** `mm:ss` / `h:mm:ss`(标尺与运输条共用)。 */
export function fmtClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}
