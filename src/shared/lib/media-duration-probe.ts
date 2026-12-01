/**
 * 输入媒体真实时长的服务端字节探针(LQW-143 建,LQW-144 补齐格式)。
 *
 * ## 为什么要有它
 *
 * 按秒计价、成片长度跟输入音频 / 视频走的工具(lip-sync / motion / replace /
 * edit / a2v / voice-changer),受理时计费秒数取的是**客户端报的** `duration`。
 * 直打接口带 `duration: 1` 挂一段三百秒的音频,就能按一秒的价拿整段成片。
 * 执行器在打供应商之前用这里量一次输入媒体的真实秒数,明显长于计费秒数就拒派;
 * 量不出也拒派(见 services/platform-executor/src/duration-guard.ts)。
 *
 * ## 为什么不复用 video-duration.ts / audio-duration.ts
 *
 * 那两份是前端价签与落库用的,**信文件头自报的数字**:MP4 读 `mvhd`,MP3 读
 * Xing / Info 帧数或按首帧码率估。对诚实文件这足够,对存心少报的文件不够 ——
 * `mvhd` 写一秒而轨道样本有三百秒,解码器照样全解;Xing 帧数同理。这里只信
 * 解码器实际会走的东西;文件头自报的总时长只能与走出来的值取大:
 *
 * - **MP4 / MOV / M4A**:按 atom 头用 Range 跳到 `moov`,逐条 `trak` 读样本表
 *   (`stts` 求和,`stsz` 样本数多于 `stts` 覆盖时按末条 delta 外推;没有样本表
 *   才退回 `mdhd`)与 `edts/elst`。每轨:有 edit list 按 edit list(播放器按它
 *   裁剪,成片就是裁剪后的长度),没有按媒体时长;整体取各轨最大。**不看
 *   `mvhd` 的 duration**(只借它的 timescale 解释 edit list)。
 * - **分片 MP4**(`moov` 带 `mvex`,或出现 `moof`):流式走全部顶层 atom,
 *   逐个 `moof/traf` 读 `tfhd`(缺省时长)与 `trun`(逐样本时长,或缺省值 ×
 *   样本数),缺省值再退到 `trex`;按轨累加,加上 `moov` 里非空样本表的时长,
 *   与 `mehd` 取大。`mdat` 用 Range 跳过。
 * - **WAV**:`fmt ` 的字节率与 `data` 块长;块长与文件实际剩余字节取小(总长取
 *   `Content-Range`)。PCM 类格式的字节率再与 `sampleRate × blockAlign` 取小
 *   (字节率字段本身也能虚报)。
 * - **MP3 / AAC(ADTS)/ FLAC / Ogg / EBML(webm、weba、mkv)/ AVI**:流式
 *   逐帧 / 逐页 / 逐块走,见 media-duration-walkers.ts。
 *
 * ## 抓取纪律
 *
 * - 只抓 `mediaBaseUrl` 那一个主机,只走 https;不跟随跳到别的主机的重定向。
 * - 每次请求(与流式读的每一段)有超时,整次探测有总预算(默认 15 秒,硬顶
 *   20 秒)。字节封顶:`moov` / `moof` 单个 8MB;要整文件走的音频 64MB;要整
 *   文件走的视频(webm / avi / 分片 MP4)取上传通道上限 MEDIA_UPLOAD_MAX_BYTES。
 *   流式解析只留一个待解析单元的余量,不整块缓存;服务端不认 Range(回 200
 *   整文件)时也只读到封顶为止。
 * - `fetchImpl` 可注入(单测不碰网络)。
 * - 永不抛:量不出一律回 `{ ok: false, reason }`,由调用方决定怎么办。
 */
import { MEDIA_UPLOAD_MAX_BYTES } from './upload-limits';
import {
  adtsFrameAt,
  createAdtsWalker,
  createAviWalker,
  createEbmlWalker,
  createFlacWalker,
  createMp3Walker,
  createOggWalker,
  fourcc,
  id3v2Length,
  mp3FrameAt,
  StreamWalker,
  u16le,
  u32,
  u32le,
  u64,
  walkBuffer,
} from './media-duration-walkers';

export { mp3FrameWalkSeconds } from './media-duration-walkers';

export type MediaFormat =
  | 'mp4'
  | 'mp3'
  | 'wav'
  | 'aac'
  | 'flac'
  | 'ogg'
  | 'webm'
  | 'avi';

export type ProbeFailureReason =
  | 'url_not_allowed'
  | 'unsupported_format'
  | 'fragmented_mp4'
  | 'parse_failed'
  | 'too_large'
  | 'fetch_failed'
  | 'redirect_blocked'
  | 'timeout';

export type MediaDurationProbe =
  | { ok: true; seconds: number; format: MediaFormat }
  | {
      ok: false;
      reason: ProbeFailureReason;
      /** 认得出的容器名;认不出为 undefined。 */
      format?: string;
    };

export type MediaUrlCheck =
  | { ok: true; url: URL }
  | { ok: false; reason: 'invalid_url' | 'not_https' | 'foreign_host' };

export interface MediaDurationProbeOptions {
  /** The only media origin this probe may fetch from (NEXT_PUBLIC_MEDIA_BASE_URL). */
  mediaBaseUrl: string;
  fetchImpl?: typeof fetch;
  /** 单次请求超时,默认 4000ms。 */
  requestTimeoutMs?: number;
  /** 整次探测总预算,默认 15000ms,硬顶 20000ms。 */
  totalBudgetMs?: number;
  /** `moov` / `moof` 单个封顶,默认 8MB。 */
  maxMoovBytes?: number;
  /** 需要整文件走的音频(MP3 / AAC / FLAC / Ogg)封顶,默认 64MB。 */
  maxAudioBytes?: number;
  /** 需要整文件走的视频(webm / avi / 分片 MP4)封顶,默认上传通道上限。 */
  maxVideoBytes?: number;
}

const HEAD_BYTES = 64 * 1024;
const DEFAULT_REQUEST_TIMEOUT_MS = 4_000;
const DEFAULT_TOTAL_BUDGET_MS = 15_000;
const MAX_TOTAL_BUDGET_MS = 20_000;
const DEFAULT_MAX_MOOV_BYTES = 8 * 1024 * 1024;
const DEFAULT_MAX_AUDIO_BYTES = 64 * 1024 * 1024;
/** 流式走读时,欠着的跳过量到这么大就断开重连、用 Range 直接跳。 */
const JUMP_BYTES = 256 * 1024;
const MAX_TOP_LEVEL_ATOMS = 64;
const MAX_WAV_CHUNKS = 64;
const MAX_REDIRECTS = 3;

// ---------------------------------------------------------------------------
// URL 白名单
// ---------------------------------------------------------------------------

/** 只认 https + 与 `mediaBaseUrl` 完全相同的主机(含端口),不带 userinfo。 */
export function checkMediaUrl(raw: string, mediaBaseUrl: string): MediaUrlCheck {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, reason: 'invalid_url' };
  }
  if (url.protocol !== 'https:') return { ok: false, reason: 'not_https' };
  let base: URL;
  try {
    base = new URL(mediaBaseUrl);
  } catch {
    // 媒体域没配对:没有任何主机算「我们的」,fail-closed。
    return { ok: false, reason: 'foreign_host' };
  }
  if (
    base.protocol !== 'https:' ||
    url.host.toLowerCase() !== base.host.toLowerCase() ||
    url.username !== '' ||
    url.password !== ''
  ) {
    return { ok: false, reason: 'foreign_host' };
  }
  return { ok: true, url };
}

// ---------------------------------------------------------------------------
// 字节工具
// ---------------------------------------------------------------------------

/** 在 `buf[from, to)` 里逐个 child atom 走,回调 (type, bodyStart, bodyEnd)。 */
function walkAtoms(
  buf: Uint8Array,
  from: number,
  to: number,
  visit: (type: string, bodyStart: number, bodyEnd: number) => void
): void {
  let at = from;
  while (at + 8 <= to) {
    let size = u32(buf, at);
    const type = fourcc(buf, at + 4);
    let header = 8;
    if (size === 1) {
      if (at + 16 > to) return;
      size = u64(buf, at + 8);
      header = 16;
    } else if (size === 0) {
      size = to - at;
    }
    if (size < header) return;
    const end = Math.min(to, at + size);
    visit(type, at + header, end);
    at = end;
  }
}

// ---------------------------------------------------------------------------
// ISO BMFF(MP4 / MOV / M4A)
// ---------------------------------------------------------------------------

export type IsoDurationResult =
  | { ok: true; seconds: number }
  | { ok: false; reason: 'fragmented_mp4' | 'parse_failed' };

interface TrackInfo {
  /** `tkhd` 的 track_ID(分片 MP4 按它把 `traf` 对回轨道)。 */
  trackId: number;
  mediaTimescale: number;
  mdhdDuration: number | null;
  sttsTicks: number;
  sttsSamples: number;
  lastDelta: number;
  stszSamples: number;
  editDurationSum: number;
  hasEdits: boolean;
}

function readTrack(moov: Uint8Array, start: number, end: number): TrackInfo {
  const track: TrackInfo = {
    trackId: 0,
    mediaTimescale: 0,
    mdhdDuration: null,
    sttsTicks: 0,
    sttsSamples: 0,
    lastDelta: 0,
    stszSamples: 0,
    editDurationSum: 0,
    hasEdits: false,
  };
  const visitStbl = (type: string, s: number, e: number) => {
    if (type === 'stts' && e - s >= 8) {
      const count = u32(moov, s + 4);
      for (let i = 0; i < count; i += 1) {
        const at = s + 8 + i * 8;
        if (at + 8 > e) break;
        const samples = u32(moov, at);
        const delta = u32(moov, at + 4);
        track.sttsSamples += samples;
        track.sttsTicks += samples * delta;
        if (samples > 0) track.lastDelta = delta;
      }
    } else if (type === 'stsz' && e - s >= 12) {
      track.stszSamples = u32(moov, s + 8);
    } else if (type === 'stz2' && e - s >= 12) {
      track.stszSamples = u32(moov, s + 8);
    }
  };
  walkAtoms(moov, start, end, (type, s, e) => {
    if (type === 'tkhd' && e - s >= 24) {
      track.trackId = moov[s] === 1 ? u32(moov, s + 20) : u32(moov, s + 12);
    } else if (type === 'edts') {
      walkAtoms(moov, s, e, (childType, cs, ce) => {
        if (childType !== 'elst' || ce - cs < 8) return;
        const version = moov[cs];
        const count = u32(moov, cs + 4);
        const entrySize = version === 1 ? 20 : 12;
        for (let i = 0; i < count; i += 1) {
          const at = cs + 8 + i * entrySize;
          if (at + entrySize > ce) break;
          const segment = version === 1 ? u64(moov, at) : u32(moov, at);
          track.editDurationSum += segment;
          track.hasEdits = true;
        }
      });
    } else if (type === 'mdia') {
      walkAtoms(moov, s, e, (childType, cs, ce) => {
        if (childType === 'mdhd' && ce - cs >= 24) {
          const version = moov[cs];
          if (version === 1) {
            if (ce - cs < 32) return;
            track.mediaTimescale = u32(moov, cs + 20);
            const duration = u64(moov, cs + 24);
            track.mdhdDuration =
              u32(moov, cs + 24) === 0xffffffff &&
              u32(moov, cs + 28) === 0xffffffff
                ? null
                : duration;
          } else {
            track.mediaTimescale = u32(moov, cs + 12);
            const duration = u32(moov, cs + 16);
            track.mdhdDuration = duration === 0xffffffff ? null : duration;
          }
        } else if (childType === 'minf') {
          walkAtoms(moov, cs, ce, (minfType, ms, me) => {
            if (minfType === 'stbl') walkAtoms(moov, ms, me, visitStbl);
          });
        }
      });
    }
  });
  return track;
}

/** 样本表时长(tick):`stts` 求和,`stsz` 登记得更多时按末条 delta 外推。 */
function sampleTableTicks(track: TrackInfo): number {
  let ticks = track.sttsTicks;
  // stsz 登记的样本多于 stts 覆盖的:解码器照样解,按末条 delta 外推。
  if (track.stszSamples > track.sttsSamples && track.lastDelta > 0) {
    ticks += (track.stszSamples - track.sttsSamples) * track.lastDelta;
  }
  return ticks;
}

interface IsoMovie {
  movieTimescale: number;
  tracks: TrackInfo[];
  fragmented: boolean;
  /** `mvex/trex`:track_ID → default_sample_duration。 */
  trexDuration: Map<number, number>;
  /** `mvex/mehd` 的 fragment_duration(movie timescale)。 */
  mehdDuration: number;
}

function readIsoMovie(moov: Uint8Array): IsoMovie {
  const movie: IsoMovie = {
    movieTimescale: 0,
    tracks: [],
    fragmented: false,
    trexDuration: new Map(),
    mehdDuration: 0,
  };
  walkAtoms(moov, 0, moov.length, (type, s, e) => {
    if (type === 'mvhd' && e - s >= 20) {
      movie.movieTimescale = moov[s] === 1 ? u32(moov, s + 20) : u32(moov, s + 12);
    } else if (type === 'mvex') {
      movie.fragmented = true;
      walkAtoms(moov, s, e, (childType, cs, ce) => {
        if (childType === 'trex' && ce - cs >= 16) {
          movie.trexDuration.set(u32(moov, cs + 4), u32(moov, cs + 12));
        } else if (childType === 'mehd' && ce - cs >= 8) {
          movie.mehdDuration =
            moov[cs] === 1 && ce - cs >= 12 ? u64(moov, cs + 4) : u32(moov, cs + 4);
        }
      });
    } else if (type === 'trak') {
      movie.tracks.push(readTrack(moov, s, e));
    }
  });
  return movie;
}

/**
 * 从整段 `moov` 体(不含 moov 自己的 8 字节头)算出真实可播放时长。
 * 不信 `mvhd.duration`;带 `mvex` → 回 `fragmented_mp4`,由调用方改走
 * 分片走读(样本在后续 `moof` 里,只看 `moov` 量不全)。
 */
export function parseIsoBmffDuration(moov: Uint8Array): IsoDurationResult {
  const { movieTimescale, tracks, fragmented } = readIsoMovie(moov);
  if (fragmented) return { ok: false, reason: 'fragmented_mp4' };

  let best = -1;
  for (const track of tracks) {
    let seconds: number | null = null;
    if (track.hasEdits && movieTimescale > 0 && track.editDurationSum > 0) {
      seconds = track.editDurationSum / movieTimescale;
    } else if (track.mediaTimescale > 0) {
      const ticks = sampleTableTicks(track);
      if (ticks > 0) seconds = ticks / track.mediaTimescale;
      else if (track.sttsSamples === 0 && track.mdhdDuration !== null) {
        // 没有样本表可读(stbl 缺失 / 截断):退回 mdhd。
        seconds = track.mdhdDuration / track.mediaTimescale;
      }
    }
    if (seconds !== null && Number.isFinite(seconds) && seconds > best) {
      best = seconds;
    }
  }
  if (best <= 0) return { ok: false, reason: 'parse_failed' };
  return { ok: true, seconds: best };
}

/**
 * 分片 MP4 的流式走读器:顶层 atom 逐个走,`moov` / `moof` 整个读进来解析,
 * 其余(`mdat` …)跳过。每轨时长 = `moov` 非空样本表 + 各 `trun` 之和;
 * `trun` 没带逐样本时长时按 `tfhd` 缺省值,再没有按 `trex` 缺省值 × 样本数。
 * 与 `mehd` 取大。
 */
class FragmentedMp4Walker extends StreamWalker {
  private movie: IsoMovie | null = null;
  private readonly fragmentTicks = new Map<number, number>();
  private fragments = 0;
  tooLarge = false;

  constructor(private readonly maxBoxBytes: number) {
    super();
    this.maxCarry = maxBoxBytes + 16;
  }

  private readMoof(moof: Uint8Array): void {
    this.fragments += 1;
    walkAtoms(moof, 0, moof.length, (type, s, e) => {
      if (type !== 'traf') return;
      let trackId = 0;
      let tfhdDuration: number | null = null;
      walkAtoms(moof, s, e, (childType, cs, ce) => {
        if (childType === 'tfhd' && ce - cs >= 8) {
          const flags = (moof[cs + 1] << 16) | (moof[cs + 2] << 8) | moof[cs + 3];
          trackId = u32(moof, cs + 4);
          let p = cs + 8;
          if (flags & 0x01) p += 8; // base_data_offset
          if (flags & 0x02) p += 4; // sample_description_index
          if (flags & 0x08 && p + 4 <= ce) tfhdDuration = u32(moof, p);
        } else if (childType === 'trun' && ce - cs >= 8) {
          const flags = (moof[cs + 1] << 16) | (moof[cs + 2] << 8) | moof[cs + 3];
          const count = u32(moof, cs + 4);
          let p = cs + 8;
          if (flags & 0x01) p += 4; // data_offset
          if (flags & 0x04) p += 4; // first_sample_flags
          let ticks = 0;
          if (flags & 0x100) {
            const entry =
              4 *
              [0x100, 0x200, 0x400, 0x800].filter((bit) => (flags & bit) !== 0).length;
            for (let k = 0; k < count && p + 4 <= ce; k += 1, p += entry) {
              ticks += u32(moof, p);
            }
          } else {
            const fallback = tfhdDuration ?? this.movie?.trexDuration.get(trackId) ?? 0;
            ticks = count * fallback;
          }
          this.fragmentTicks.set(trackId, (this.fragmentTicks.get(trackId) ?? 0) + ticks);
        }
      });
    });
  }

  protected consume(buf: Uint8Array, eof: boolean): number {
    let at = 0;
    for (;;) {
      if (at + 8 > buf.length) return eof ? buf.length : at;
      let size = u32(buf, at);
      const type = fourcc(buf, at + 4);
      let header = 8;
      if (size === 1) {
        if (at + 16 > buf.length) return eof ? buf.length : at;
        size = u64(buf, at + 8);
        header = 16;
      } else if (size === 0) {
        // 延伸到文件尾的 atom(一般是末尾的 mdat):后面没有 moof 了。
        if (type === 'moov' || type === 'moof') this.broken = true;
        else this.finished = true;
        return buf.length;
      }
      if (size < header) {
        this.broken = true;
        return buf.length;
      }
      if (type === 'moov' || type === 'moof') {
        if (size - header > this.maxBoxBytes) {
          this.tooLarge = true;
          this.broken = true;
          return buf.length;
        }
        if (at + size > buf.length) return eof ? buf.length : at;
        const body = buf.subarray(at + header, at + size);
        if (type === 'moov') this.movie = readIsoMovie(body);
        else this.readMoof(body);
        at += size;
        continue;
      }
      if (at + size <= buf.length) {
        at += size;
        continue;
      }
      this.skip(at + size - buf.length);
      return buf.length;
    }
  }

  result(): number | null {
    if (this.broken || !this.movie) return null;
    const { movie } = this;
    let best =
      movie.movieTimescale > 0 ? movie.mehdDuration / movie.movieTimescale : 0;
    for (const track of movie.tracks) {
      if (track.mediaTimescale <= 0) continue;
      const ticks =
        sampleTableTicks(track) + (this.fragmentTicks.get(track.trackId) ?? 0);
      best = Math.max(best, ticks / track.mediaTimescale);
    }
    return Number.isFinite(best) && best > 0 ? best : null;
  }
}

/** 纯函数版:整段分片 MP4 字节 → 秒数(量不出回 null)。 */
export function fragmentedMp4DurationSeconds(
  file: Uint8Array,
  maxBoxBytes = DEFAULT_MAX_MOOV_BYTES
): number | null {
  return walkBuffer(new FragmentedMp4Walker(maxBoxBytes), file);
}

// ---------------------------------------------------------------------------
// WAV
// ---------------------------------------------------------------------------

/** `fmt ` 体 → 用于换算的字节率(PCM 类与 sampleRate × blockAlign 取小)。 */
function wavByteRate(fmt: Uint8Array): number | null {
  if (fmt.length < 16) return null;
  const formatTag = u16le(fmt, 0);
  const sampleRate = u32le(fmt, 4);
  const byteRate = u32le(fmt, 8);
  const blockAlign = u16le(fmt, 12);
  const candidates = [byteRate];
  // PCM / IEEE float / A-law / μ-law / extensible:解码器按采样率 × 块对齐走。
  if ([1, 3, 6, 7, 0xfffe].includes(formatTag)) {
    candidates.push(sampleRate * blockAlign);
  }
  const positive = candidates.filter((n) => Number.isFinite(n) && n > 0);
  return positive.length > 0 ? Math.min(...positive) : null;
}

/**
 * 纯函数版:给定 `fmt ` 体、`data` 块的起点与自报长度、文件总长,算秒数。
 * 自报长度与文件实际剩余字节取小;自报 0 / 0xFFFFFFFF(流式写出)按剩余。
 */
export function wavSecondsFrom(opts: {
  fmt: Uint8Array;
  dataStart: number;
  declaredDataBytes: number;
  totalBytes: number | null;
}): number | null {
  const rate = wavByteRate(opts.fmt);
  if (!rate) return null;
  const streaming =
    opts.declaredDataBytes === 0 || opts.declaredDataBytes === 0xffffffff;
  const remaining =
    opts.totalBytes === null ? null : Math.max(0, opts.totalBytes - opts.dataStart);
  let dataBytes: number | null;
  if (streaming) dataBytes = remaining;
  else if (remaining === null) dataBytes = opts.declaredDataBytes;
  else dataBytes = Math.min(opts.declaredDataBytes, remaining);
  if (dataBytes === null || dataBytes <= 0) return null;
  return dataBytes / rate;
}

// ---------------------------------------------------------------------------
// 抓取
// ---------------------------------------------------------------------------

class ProbeAbort extends Error {
  constructor(readonly reason: ProbeFailureReason) {
    super(reason);
  }
}

interface FetchCtx {
  url: URL;
  fetchImpl: typeof fetch;
  deadline: number;
  requestTimeoutMs: number;
}

interface FetchedBytes {
  bytes: Uint8Array;
  /** 文件总长;服务端没给就是 null。 */
  total: number | null;
}

function totalFromHeaders(res: Response): number | null {
  const range = res.headers.get('content-range');
  if (range) {
    const match = /\/(\d+)\s*$/.exec(range);
    return match ? Number(match[1]) : null;
  }
  if (res.status === 200) {
    const length = res.headers.get('content-length');
    if (length && /^\d+$/.test(length)) return Number(length);
  }
  return null;
}

/** 读响应体至多 `limit` 字节(到了就取消剩下的流)。 */
async function readUpTo(res: Response, limit: number): Promise<Uint8Array> {
  const reader = res.body?.getReader();
  if (!reader) {
    const whole = new Uint8Array(await res.arrayBuffer());
    return whole.subarray(0, limit);
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (size < limit) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.byteLength;
  }
  if (size >= limit) await reader.cancel().catch(() => undefined);
  const out = new Uint8Array(Math.min(size, limit));
  let offset = 0;
  for (const chunk of chunks) {
    const take = Math.min(chunk.byteLength, out.length - offset);
    out.set(chunk.subarray(0, take), offset);
    offset += take;
    if (offset >= out.length) break;
  }
  return out;
}

/**
 * 发 `Range: bytes=start-end` 并处理重定向:只在同一主机、https 内跟随,
 * 跳去别的主机一律不跟。回最终响应(状态码由调用方判)。
 */
async function openRange(
  ctx: FetchCtx,
  start: number,
  endInclusive: number,
  signal: AbortSignal
): Promise<Response> {
  let current = ctx.url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const res = await ctx.fetchImpl(current.toString(), {
      headers: { Range: `bytes=${start}-${endInclusive}` },
      redirect: 'manual',
      signal,
    });
    if (res.type === 'opaqueredirect') throw new ProbeAbort('redirect_blocked');
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) throw new ProbeAbort('fetch_failed');
      let next: URL;
      try {
        next = new URL(location, current);
      } catch {
        throw new ProbeAbort('redirect_blocked');
      }
      if (next.protocol !== 'https:' || next.host !== ctx.url.host) {
        throw new ProbeAbort('redirect_blocked');
      }
      current = next;
      continue;
    }
    return res;
  }
  throw new ProbeAbort('redirect_blocked');
}

/** 一次等待受单次超时与总预算双重约束;超时即 abort 这条连接。 */
async function withTimeout<T>(
  ctx: FetchCtx,
  controller: AbortController,
  pending: Promise<T>
): Promise<T> {
  // 超时先赢时,迟到的 pending 失败不能变成 unhandled rejection。
  pending.catch(() => undefined);
  const remaining = ctx.deadline - Date.now();
  if (remaining <= 0) {
    controller.abort();
    throw new ProbeAbort('timeout');
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new ProbeAbort('timeout'));
    }, Math.min(ctx.requestTimeoutMs, remaining));
  });
  try {
    return await Promise.race([pending, timeout]);
  } catch (error) {
    if (error instanceof ProbeAbort) throw error;
    if (controller.signal.aborted) throw new ProbeAbort('timeout');
    throw new ProbeAbort('fetch_failed');
  } finally {
    clearTimeout(timer);
  }
}

/** 取 `[start, start + length)`。 */
async function fetchRange(
  ctx: FetchCtx,
  start: number,
  length: number
): Promise<FetchedBytes> {
  const controller = new AbortController();
  const work = async (): Promise<FetchedBytes> => {
    const res = await openRange(ctx, start, start + length - 1, controller.signal);
    if (!res.ok) throw new ProbeAbort('fetch_failed');
    const total = totalFromHeaders(res);
    if (res.status === 206) {
      return { bytes: await readUpTo(res, length), total };
    }
    // 200 = 服务端不认 Range,整文件从头来:只读到 start + length 为止。
    const upTo = await readUpTo(res, start + length);
    return {
      bytes: upTo.subarray(Math.min(start, upTo.length)),
      total: total ?? (upTo.length < start + length ? upTo.length : null),
    };
  };
  return withTimeout(ctx, controller, work());
}

/** 先看已有的头部缓冲,覆盖不到再发 Range。 */
async function bytesAt(
  ctx: FetchCtx,
  head: FetchedBytes,
  start: number,
  length: number
): Promise<Uint8Array> {
  if (start + length <= head.bytes.length) {
    return head.bytes.subarray(start, start + length);
  }
  if (head.total !== null && start >= head.total) return new Uint8Array(0);
  return (await fetchRange(ctx, start, length)).bytes;
}

/**
 * 把整个文件从头流式喂给走读器(头部缓冲先喂)。文件超过 `capBytes` →
 * too_large。走读器欠着一大段要跳过时,断开重连、用 Range 直接跳过去
 * (服务端不认 Range 时只能顺着读)。每段读都受超时与总预算约束。
 */
async function streamWalk(
  ctx: FetchCtx,
  head: FetchedBytes,
  walker: StreamWalker,
  capBytes: number
): Promise<void> {
  if (head.total !== null && head.total > capBytes) {
    throw new ProbeAbort('too_large');
  }
  walker.push(head.bytes);
  let pos = head.bytes.length;
  const headIsWhole =
    head.total !== null ? pos >= head.total : head.bytes.length < HEAD_BYTES;
  if (!headIsWhole) {
    for (;;) {
      if (walker.done()) return;
      const skip = walker.pendingSkip();
      if (skip > 0) {
        walker.jumped(skip);
        pos += skip;
      }
      if (head.total !== null && pos >= head.total) break;
      if (pos > capBytes) throw new ProbeAbort('too_large');
      const controller = new AbortController();
      const res = await withTimeout(
        ctx,
        controller,
        openRange(ctx, pos, capBytes, controller.signal)
      );
      if (res.status === 416) break;
      if (!res.ok) throw new ProbeAbort('fetch_failed');
      const ranged = res.status === 206;
      const reader = res.body?.getReader();
      if (!reader) break;
      // 200 = 整文件从头来:先丢掉已经喂过的部分。
      let discard = ranged ? 0 : pos;
      let reopen = false;
      try {
        for (;;) {
          const { done, value } = await withTimeout(ctx, controller, reader.read());
          if (done) break;
          let chunk = value;
          if (discard > 0) {
            const drop = Math.min(discard, chunk.length);
            discard -= drop;
            chunk = chunk.subarray(drop);
            if (chunk.length === 0) continue;
          }
          walker.push(chunk);
          pos += chunk.length;
          if (pos > capBytes) throw new ProbeAbort('too_large');
          if (walker.done()) return;
          if (ranged && walker.pendingSkip() >= JUMP_BYTES) {
            reopen = true;
            break;
          }
        }
      } finally {
        controller.abort();
        reader.cancel().catch(() => undefined);
      }
      if (!reopen) break;
    }
  }
  walker.end();
}

const ISO_TOP_LEVEL = new Set([
  'ftyp',
  'styp',
  'sidx',
  'moov',
  'moof',
  'mdat',
  'free',
  'wide',
  'skip',
  'pnot',
]);

async function walkWith(
  ctx: FetchCtx,
  head: FetchedBytes,
  walker: StreamWalker,
  capBytes: number,
  format: MediaFormat
): Promise<MediaDurationProbe> {
  await streamWalk(ctx, head, walker, capBytes);
  const seconds = walker.result();
  return seconds === null || !Number.isFinite(seconds) || seconds <= 0
    ? { ok: false, reason: 'parse_failed', format }
    : { ok: true, seconds, format };
}

async function probeFragmentedMp4(
  ctx: FetchCtx,
  head: FetchedBytes,
  limits: ProbeLimits
): Promise<MediaDurationProbe> {
  const walker = new FragmentedMp4Walker(limits.maxMoovBytes);
  await streamWalk(ctx, head, walker, limits.maxVideoBytes);
  if (walker.tooLarge) return { ok: false, reason: 'too_large', format: 'mp4' };
  const seconds = walker.result();
  return seconds === null
    ? { ok: false, reason: 'parse_failed', format: 'mp4' }
    : { ok: true, seconds, format: 'mp4' };
}

async function probeIso(
  ctx: FetchCtx,
  head: FetchedBytes,
  limits: ProbeLimits
): Promise<MediaDurationProbe> {
  let offset = 0;
  for (let i = 0; i < MAX_TOP_LEVEL_ATOMS; i += 1) {
    const atomHead = await bytesAt(ctx, head, offset, 16);
    if (atomHead.length < 8) break;
    let size = u32(atomHead, 0);
    const type = fourcc(atomHead, 4);
    let header = 8;
    if (size === 1) {
      if (atomHead.length < 16) break;
      size = u64(atomHead, 8);
      header = 16;
    }
    if (type === 'moof') return probeFragmentedMp4(ctx, head, limits);
    if (type === 'moov') {
      if (size === 0) return { ok: false, reason: 'parse_failed', format: 'mp4' };
      if (size - header > limits.maxMoovBytes) {
        return { ok: false, reason: 'too_large', format: 'mp4' };
      }
      const body = await bytesAt(ctx, head, offset + header, size - header);
      if (body.length < size - header) {
        return { ok: false, reason: 'parse_failed', format: 'mp4' };
      }
      const parsed = parseIsoBmffDuration(body);
      if (parsed.ok) return { ok: true, seconds: parsed.seconds, format: 'mp4' };
      if (parsed.reason === 'fragmented_mp4') {
        return probeFragmentedMp4(ctx, head, limits);
      }
      return { ok: false, reason: parsed.reason, format: 'mp4' };
    }
    if (size === 0 || size < header) break;
    offset += size;
    if (head.total !== null && offset >= head.total) break;
  }
  return { ok: false, reason: 'parse_failed', format: 'mp4' };
}

async function probeWav(
  ctx: FetchCtx,
  head: FetchedBytes
): Promise<MediaDurationProbe> {
  let fmt: Uint8Array | null = null;
  let at = 12;
  for (let i = 0; i < MAX_WAV_CHUNKS; i += 1) {
    const chunkHead = await bytesAt(ctx, head, at, 8);
    if (chunkHead.length < 8) break;
    const id = fourcc(chunkHead, 0);
    const size = u32le(chunkHead, 4);
    if (id === 'fmt ') {
      fmt = await bytesAt(ctx, head, at + 8, Math.min(size, 64));
    } else if (id === 'data') {
      if (!fmt) break;
      const seconds = wavSecondsFrom({
        fmt,
        dataStart: at + 8,
        declaredDataBytes: size,
        totalBytes: head.total,
      });
      return seconds === null
        ? { ok: false, reason: 'parse_failed', format: 'wav' }
        : { ok: true, seconds, format: 'wav' };
    }
    at += 8 + size + (size & 1);
  }
  return { ok: false, reason: 'parse_failed', format: 'wav' };
}

/** 帧 `at` 可信 = 帧头合法,且下一帧也合法(或下一帧超出已读范围)。 */
function confirmedAt(
  b: Uint8Array,
  at: number,
  frameAt: (buf: Uint8Array, at: number) => { length: number } | null
): boolean {
  const frame = frameAt(b, at);
  if (!frame) return false;
  const next = at + frame.length;
  return next + 7 > b.length || frameAt(b, next) !== null;
}

type Sniffed = MediaFormat | 'unknown';

/** 按头部字节认容器(不看扩展名:扩展名是用户给的)。 */
function sniffFormat(b: Uint8Array): Sniffed {
  if (b.length >= 8 && ISO_TOP_LEVEL.has(fourcc(b, 4))) return 'mp4';
  if (b.length >= 12 && fourcc(b, 0) === 'RIFF') {
    if (fourcc(b, 8) === 'WAVE') return 'wav';
    if (fourcc(b, 8) === 'AVI ') return 'avi';
  }
  if (b.length >= 4 && u32(b, 0) === 0x1a45dfa3) return 'webm';
  if (b.length >= 4 && fourcc(b, 0) === 'OggS') return 'ogg';
  if (b.length >= 4 && fourcc(b, 0) === 'fLaC') return 'flac';
  if (b.length >= 3 && b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) {
    // ID3v2 前缀:MP3 最常见,FLAC / ADTS 也有人这么写。
    let at = 0;
    for (let tag = id3v2Length(b, at); tag > 0; tag = id3v2Length(b, at)) at += tag;
    if (at + 4 <= b.length && fourcc(b, at) === 'fLaC') return 'flac';
    if (confirmedAt(b, at, adtsFrameAt)) return 'aac';
    return 'mp3';
  }
  if (confirmedAt(b, 0, mp3FrameAt)) return 'mp3';
  if (confirmedAt(b, 0, adtsFrameAt)) return 'aac';
  return 'unknown';
}

interface ProbeLimits {
  maxMoovBytes: number;
  maxAudioBytes: number;
  maxVideoBytes: number;
}

/**
 * 量一段我们媒体域上的音频 / 视频的真实秒数。永不抛。
 * URL 不在白名单 → `url_not_allowed`,且**一次抓取都不发**。
 */
export async function probeMediaDuration(
  rawUrl: string,
  opts: MediaDurationProbeOptions
): Promise<MediaDurationProbe> {
  const check = checkMediaUrl(rawUrl, opts.mediaBaseUrl);
  if (!check.ok) return { ok: false, reason: 'url_not_allowed' };
  const ctx: FetchCtx = {
    url: check.url,
    fetchImpl: opts.fetchImpl ?? fetch,
    deadline:
      Date.now() +
      Math.min(opts.totalBudgetMs ?? DEFAULT_TOTAL_BUDGET_MS, MAX_TOTAL_BUDGET_MS),
    requestTimeoutMs: opts.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS,
  };
  const limits: ProbeLimits = {
    maxMoovBytes: opts.maxMoovBytes ?? DEFAULT_MAX_MOOV_BYTES,
    maxAudioBytes: opts.maxAudioBytes ?? DEFAULT_MAX_AUDIO_BYTES,
    maxVideoBytes: opts.maxVideoBytes ?? MEDIA_UPLOAD_MAX_BYTES,
  };
  let format: MediaFormat | undefined;
  try {
    const head = await fetchRange(ctx, 0, HEAD_BYTES);
    const sniffed = sniffFormat(head.bytes);
    if (sniffed === 'unknown') return { ok: false, reason: 'unsupported_format' };
    format = sniffed;
    switch (sniffed) {
      case 'mp4':
        return await probeIso(ctx, head, limits);
      case 'wav':
        return await probeWav(ctx, head);
      case 'mp3':
        return await walkWith(ctx, head, createMp3Walker(), limits.maxAudioBytes, 'mp3');
      case 'aac':
        return await walkWith(ctx, head, createAdtsWalker(), limits.maxAudioBytes, 'aac');
      case 'flac':
        return await walkWith(ctx, head, createFlacWalker(), limits.maxAudioBytes, 'flac');
      case 'ogg':
        return await walkWith(ctx, head, createOggWalker(), limits.maxAudioBytes, 'ogg');
      case 'webm':
        return await walkWith(ctx, head, createEbmlWalker(), limits.maxVideoBytes, 'webm');
      case 'avi':
        return await walkWith(ctx, head, createAviWalker(), limits.maxVideoBytes, 'avi');
    }
  } catch (error) {
    return {
      ok: false,
      reason: error instanceof ProbeAbort ? error.reason : 'parse_failed',
      ...(format ? { format } : {}),
    };
  }
}
