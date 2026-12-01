import { DirectorFilter } from '@/shared/contracts/director-filter';
/**
 * Director 导出的 ffmpeg 合成计划(P6):四轨快照 → ffmpeg CLI 参数。
 *
 * 纯函数、零 IO:worker(Cloud Run)拿 plan 直接 spawn ffmpeg;单测在
 * 这里把滤镜图钉死,合成正确性不靠上机试错。
 *
 * 合成策略:
 * - 画布 = color 黑底(总时长),视频 clip 各自 trim(源窗)→ setpts
 *   (变速 + 平移到 timeline_start)→ scale/pad 到目标分辨率 → overlay
 *   叠上画布(clip 之间的空档自然是黑)。
 * - 音频 = 视频 clip 自带音轨(hasAudio 才引用,ffmpeg 引用不存在的流
 *   直接报错)+ bgm/vo 资源轨,各自 atrim/atempo/volume/adelay,最后
 *   amix(normalize=0:不要自动压低,音量语义 = clip.volume)。
 * - 字幕 = drawtext 逐条 enable=between(t,…),样式从 clip.style 映射,
 */

import type { ExportSoundBed } from '@/shared/contracts/director-sound-design';
import {
  directorVisualTransform,
  type DirectorVisualTransform,
} from '@/shared/contracts/director-visual';
import { wrapDirectorCaption } from '@/shared/lib/director-caption-layout';
import {
  directorClipDurationMs,
  directorClipsInLayerOrder,
} from '@/shared/lib/director-timeline-timing';

export interface ExportFormat {
  width: number;
  height: number;
  fps: number;
  sampleRate: number;
}

export interface ExportVideoClip {
  visual?: DirectorVisualTransform;
  /** Explicit image inserts are held; generated starting frames stay incomplete. */
  mediaType?: 'video' | 'image';
  /** 可下载的绝对 URL(worker 直接当 ffmpeg input)。 */
  url: string;
  timelineStartMs: number;
  sourceInMs: number;
  sourceOutMs: number;
  speed: number;
  volume: number;
  /** 源视频有没有音轨(版本 metadata / worker ffprobe 兜底)。 */
  hasAudio: boolean;
}

export interface ExportAudioClip {
  sourceInMs?: number;
  sourceOutMs?: number | null;
  speed?: number;
  url: string;
  timelineStartMs: number;
  /** 截取时长;null = 整条。 */
  durationMs: number | null;
  volume: number;
}

export interface ExportTextClip {
  timelineStartMs: number;
  durationMs: number;
  text: string;
  fontSize: number;
  color: string;
  fontWeight: 'regular' | 'medium' | 'bold';
  /** 相对坐标(0..1),y 是文本中心的纵向位置。 */
  x: number;
  y: number;
}

export interface ExportFilterClip {
  filter: DirectorFilter;
  timelineStartMs: number;
  durationMs: number;
}

export interface ExportSnapshot {
  filters?: ExportFilterClip[];
  /** Contains deliberate still holds; rendering does not imply playback acceptance. */
  isRoughCut?: boolean;
  format: ExportFormat;
  video: ExportVideoClip[];
  bgm: ExportAudioClip[];
  vo: ExportAudioClip[];
  captions: ExportTextClip[];
  soundBeds?: ExportSoundBed[];
}

export interface FfmpegPlan {
  /** 按序的输入 URL(-i 逐个)。 */
  inputs: string[];
  filterComplex: string;
  /** 最终视频/音频流标签。 */
  videoLabel: string;
  audioLabel: string | null;
  /** 输出编码参数(不含输出文件名)。 */
  outputArgs: string[];
  /** 成片总时长(ms)。 */
  durationMs: number;
}

export interface BuildFfmpegPlanOptions {
  filterPaths?: string[];
  /** 字幕字体文件(drawtext fontfile;缺省走 fontconfig 系统字体)。 */
  captionFontfile?: string;
}

const STYLE_BASE_HEIGHT = 720;

const ms = (value: number) => (value / 1000).toFixed(3);

/**
 * drawtext 文本转义:ffmpeg 滤镜参数里 \\ ' : % 都是元字符,漏一个就是
 * 滤镜图解析错误(或注入任意参数)。顺序:先反斜杠再其它。
 */
export function escapeDrawtext(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/:/g, '\\:')
    .replace(/%/g, '\\%');
}

/**
 * 颜色白名单化(安全实锤):cap.color 是用户可控字符串,直接插进
 * filter_complex 里的 `fontcolor=${color}` 会让 `,` `[` `=` 逃逸 drawtext
 * 参数、注入 movie= 等任意滤镜(LFI/SSRF)。只放行 #RRGGBB / #RRGGBBAA /
 * 一小撮命名色,其余回落白色 —— drawtext 的 fontcolor 语义本就只吃这些。
 */
const NAMED_COLORS = new Set([
  'white',
  'black',
  'red',
  'green',
  'blue',
  'yellow',
  'cyan',
  'magenta',
  'gray',
]);
export function safeColor(raw: unknown): string {
  if (typeof raw !== 'string') return 'white';
  const value = raw.trim();
  if (/^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(value)) return value;
  if (NAMED_COLORS.has(value.toLowerCase())) return value.toLowerCase();
  return 'white';
}

/**
 * fontfile 白名单化(纪律同 safeColor):路径进 filter_complex 的 drawtext
 * 参数,`'` `,` `[` `=` 等元字符会逃逸 drawtext、注入 movie= 等任意滤镜。
 * 只放行路径字符,其余回落 undefined = 不带 fontfile(走 fontconfig 默认,
 * 宁豆腐不注图)。
 */
const FONTFILE_PATTERN = /^[A-Za-z0-9/_.-]+$/;
export function safeFontfile(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const value = raw.trim();
  return value.length > 0 && FONTFILE_PATTERN.test(value) ? value : undefined;
}

/** bold 字幕切同族 Bold 文件(命名约定 Regular↔Bold;不匹配则沿用同文件)。 */
function boldFontfile(fontfile: string): string {
  return fontfile.replace(/Regular(\.[^./]*)?$/, 'Bold$1');
}

/** atempo 只收 0.5..2,超界要链乘(0.25 = atempo=0.5,atempo=0.5)。 */
export function atempoChain(speed: number): string {
  const parts: number[] = [];
  let rest = speed;
  while (rest > 2) {
    parts.push(2);
    rest /= 2;
  }
  while (rest < 0.5) {
    parts.push(0.5);
    rest /= 0.5;
  }
  parts.push(Number(rest.toFixed(6)));
  return parts.map((p) => `atempo=${p}`).join(',');
}

export function videoClipDurationMs(clip: ExportVideoClip): number {
  return directorClipDurationMs(clip);
}

export function buildFfmpegPlan(
  snapshot: ExportSnapshot,
  opts: BuildFfmpegPlanOptions = {}
): FfmpegPlan {
  const { format } = snapshot;
  const video = directorClipsInLayerOrder(snapshot.video);

  const ends: number[] = [
    ...video.map((c) => c.timelineStartMs + videoClipDurationMs(c)),
    ...snapshot.bgm.map(
      (c) => c.timelineStartMs + directorClipDurationMs(c, 0)
    ),
    ...snapshot.vo.map((c) => c.timelineStartMs + directorClipDurationMs(c, 0)),
    ...snapshot.captions.map((c) => c.timelineStartMs + c.durationMs),
    ...(snapshot.filters ?? []).map((c) => c.timelineStartMs + c.durationMs),
  ];
  const durationMs = Math.max(1000, ...ends, 0);

  const inputs: string[] = [];
  const chains: string[] = [];
  const audioLabels: string[] = [];

  // 画布黑底。
  chains.push(
    `color=c=black:s=${format.width}x${format.height}:r=${format.fps}:d=${ms(durationMs)}[base0]`
  );

  let baseIdx = 0;
  video.forEach((clip, i) => {
    const inputIdx = inputs.length;
    inputs.push(clip.url);
    const label = `v${i}`;
    const visual = directorVisualTransform({ visual: clip.visual });
    const transformed =
      visual.width !== 100 ||
      visual.x !== 50 ||
      visual.y !== 50 ||
      visual.rotation !== 0;
    const width = Math.max(
      2,
      Math.round((format.width * visual.width) / 100 / 2) * 2
    );
    const height = Math.max(
      2,
      Math.round((format.height * visual.width) / 100 / 2) * 2
    );
    const angle = ((visual.rotation * Math.PI) / 180).toFixed(8);
    const transform = transformed
      ? `scale=${width}:${height},format=rgba,rotate=${angle}:ow=rotw(${angle}):oh=roth(${angle}):c=none,`
      : '';
    const placement = transformed
      ? `x=${(format.width * visual.x) / 100}-overlay_w/2:y=${(format.height * visual.y) / 100}-overlay_h/2:`
      : '';
    const pictureTiming =
      clip.mediaType === 'image'
        ? `tpad=stop_mode=clone:stop_duration=${ms(videoClipDurationMs(clip))},trim=duration=${ms(videoClipDurationMs(clip))},setpts=PTS-STARTPTS+${ms(clip.timelineStartMs)}/TB,`
        : `trim=start=${ms(clip.sourceInMs)}:end=${ms(clip.sourceOutMs)},setpts=(PTS-STARTPTS)/${clip.speed}+${ms(clip.timelineStartMs)}/TB,`;
    chains.push(
      `[${inputIdx}:v]${pictureTiming}` +
        `scale=${format.width}:${format.height}:force_original_aspect_ratio=decrease,` +
        `pad=${format.width}:${format.height}:(ow-iw)/2:(oh-ih)/2,` +
        // Supplier endpoints sometimes finish one frame before the quoted window.
        // Fill only a 100ms rounding gap; the overlay is bounded by the requested window.
        `${transform}fps=${format.fps},tpad=stop_mode=clone:stop_duration=0.1,setsar=1[${label}]`
    );
    chains.push(
      `[base${baseIdx}][${label}]overlay=${placement}eof_action=pass:` +
        `enable='gte(t,${ms(clip.timelineStartMs)})*lt(t,${ms(clip.timelineStartMs + videoClipDurationMs(clip))})'[base${baseIdx + 1}]`
    );
    baseIdx += 1;

    if (clip.mediaType !== 'image' && clip.hasAudio && clip.volume > 0) {
      const aLabel = `va${i}`;
      const delay = Math.round(clip.timelineStartMs);
      chains.push(
        `[${inputIdx}:a]atrim=start=${ms(clip.sourceInMs)}:end=${ms(clip.sourceOutMs)},` +
          `asetpts=PTS-STARTPTS,${atempoChain(clip.speed)},` +
          `volume=${clip.volume},adelay=${delay}|${delay},` +
          `aresample=${format.sampleRate}[${aLabel}]`
      );
      audioLabels.push(aLabel);
    }
  });

  const addResourceAudio = (clips: ExportAudioClip[], prefix: string): void => {
    clips.forEach((clip, i) => {
      if (clip.volume <= 0) return;
      const inputIdx = inputs.length;
      inputs.push(clip.url);
      const label = `${prefix}${i}`;
      const delay = Math.round(clip.timelineStartMs);
      const speed = clip.speed ?? 1;
      const sourceInMs = clip.sourceInMs ?? 0;
      const sourceOutMs =
        clip.sourceOutMs ??
        (clip.durationMs != null ? sourceInMs + clip.durationMs * speed : null);
      const trim = `atrim=start=${ms(sourceInMs)}${sourceOutMs != null ? `:end=${ms(sourceOutMs)}` : ''},`;
      chains.push(
        `[${inputIdx}:a]${trim}asetpts=PTS-STARTPTS,${atempoChain(speed)},` +
          `volume=${clip.volume},adelay=${delay}|${delay},` +
          `aresample=${format.sampleRate}[${label}]`
      );
      audioLabels.push(label);
    });
  };
  addResourceAudio(snapshot.bgm, 'bgm');
  addResourceAudio(snapshot.vo, 'vo');

  // 字幕:在最终画面上逐条 drawtext。
  let videoLabel = `base${baseIdx}`;
  // Grade the assembled picture before subtitles, using the identical RGB LUT
  // and trilinear interpolation as the browser. Half-open timeline boundaries.
  (snapshot.filters ?? []).forEach((clip, i) => {
    const filter = DirectorFilter.parse(clip.filter);
    if (filter.intensity === 0) return;
    const path = opts.filterPaths?.[i];
    if (!path || !/^[A-Za-z0-9/_.-]+\.cube$/.test(path))
      throw new Error('Missing prepared filter LUT');
    if (
      ![clip.timelineStartMs, clip.durationMs].every(Number.isFinite) ||
      clip.timelineStartMs < 0 ||
      clip.durationMs <= 0
    )
      throw new Error('Invalid filter timing');
    const next = `graded${i}`;
    chains.push(
      `[${videoLabel}]lut3d=file=${path}:interp=trilinear:enable='gte(t,${ms(clip.timelineStartMs)})*lt(t,${ms(clip.timelineStartMs + clip.durationMs)})'[${next}]`
    );
    videoLabel = next;
  });
  if (snapshot.captions.length > 0) {
    const scale = format.height / STYLE_BASE_HEIGHT;
    // fontfile 白名单化后才进滤镜串;bold 切同族 Bold 文件(默认字体无
    // CJK 字形,渲染容器经 CAPTION_FONTFILE 指到 vendor 的 Noto Sans CJK)。
    const fontfile = safeFontfile(opts.captionFontfile);
    const draws = snapshot.captions
      .flatMap((cap) => {
        const size = Math.max(8, Math.round(cap.fontSize * scale));
        const from = ms(cap.timelineStartMs);
        const to = ms(cap.timelineStartMs + cap.durationMs);
        const weightBold =
          cap.fontWeight === 'bold' ? ':borderw=3' : ':borderw=2';
        const fontParam =
          fontfile == null
            ? ''
            : `fontfile=${
                cap.fontWeight === 'bold' ? boldFontfile(fontfile) : fontfile
              }:`;
        // 数值字段夹到有限区间(x/y/size 也进 filter 串,虽是我们生成的,
        // 但 NaN/Infinity 会拼出坏滤镜图);颜色白名单化。
        const x = Math.min(1, Math.max(0, cap.x)).toFixed(3);
        const y = Math.min(1, Math.max(0, cap.y)).toFixed(3);
        const lines = wrapDirectorCaption(
          cap.text,
          format.width / scale,
          cap.fontSize
        );
        const lineHeight = Math.ceil(size * 1.15);
        const blockHeight = size + (lines.length - 1) * lineHeight;
        return lines.map(
          (line, index) =>
            `drawtext=${fontParam}text='${escapeDrawtext(line)}':fontsize=${size}:` +
            `fontcolor=${safeColor(cap.color)}:bordercolor=black${weightBold}:` +
            `x=(w-text_w)*${x}:y=` +
            (lines.length === 1
              ? `(h-text_h)*${y}`
              : `(h-${blockHeight})*${y}+${index * lineHeight}`) +
            ':' +
            `enable='between(t,${from},${to})'`
        );
      })
      .join(',');
    chains.push(`[${videoLabel}]${draws}[vout]`);
    videoLabel = 'vout';
  }

  for (const [index, bed] of (snapshot.soundBeds ?? []).entries()) {
    if (
      !['city', 'car', 'room', 'wind'].includes(bed.ambience) ||
      !Number.isFinite(bed.volume) ||
      bed.volume < 0 ||
      bed.volume > 0.08 ||
      !Number.isFinite(bed.timelineStartMs) ||
      bed.timelineStartMs < 0 ||
      !Number.isFinite(bed.durationMs) ||
      bed.durationMs <= 0 ||
      bed.durationMs > 600000
    )
      throw new Error('Invalid episode sound bed.');
    const end = Math.min(durationMs, bed.timelineStartMs + bed.durationMs);
    if (end <= bed.timelineStartMs || bed.volume === 0) continue;
    const seconds = (end - bed.timelineStartMs) / 1000;
    const cutoff = { city: 1100, car: 240, room: 500, wind: 800 }[bed.ambience];
    const label = `soundbed${index}`;
    // Fixed seed makes every reviewed/exported render use the same original sound.
    chains.push(
      `anoisesrc=color=brown:seed=2718:sample_rate=${format.sampleRate}:amplitude=${bed.volume}:duration=${seconds.toFixed(3)},highpass=f=35,lowpass=f=${cutoff},afade=t=in:d=${Math.min(0.15, seconds / 2).toFixed(3)},afade=t=out:st=${Math.max(0, seconds - 0.15).toFixed(3)}:d=${Math.min(0.15, seconds / 2).toFixed(3)},adelay=${Math.round(bed.timelineStartMs)}:all=1[${label}]`
    );
    audioLabels.push(label);
  }
  let audioLabel: string | null = null;
  if (audioLabels.length === 1) {
    audioLabel = audioLabels[0];
  } else if (audioLabels.length > 1) {
    chains.push(
      `${audioLabels.map((l) => `[${l}]`).join('')}amix=inputs=${audioLabels.length}:duration=longest:normalize=0[aout]`
    );
    audioLabel = 'aout';
  }

  return {
    inputs,
    filterComplex: chains.join(';'),
    videoLabel,
    audioLabel,
    outputArgs: [
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '20',
      '-pix_fmt',
      'yuv420p',
      ...(audioLabel
        ? ['-c:a', 'aac', '-ar', String(format.sampleRate)]
        : ['-an']),
      '-t',
      ms(durationMs),
      '-movflags',
      '+faststart',
    ],
    durationMs,
  };
}
