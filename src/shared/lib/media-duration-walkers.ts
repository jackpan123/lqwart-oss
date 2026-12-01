/**
 * 输入媒体时长探针的流式走读器(LQW-144,供 media-duration-probe.ts 用)。
 *
 * 每个格式一只「推式」走读器:抓取层把响应体一段段 `push` 进来,走读器只留
 * 一个待解析单元(一帧 / 一页 / 一个元素头)的余量,其余字节随读随丢 —— 64MB
 * 的音频也不整块缓存。大块正文(视频块、mdat)走 `skip`,抓取层看到大段跳过
 * 时可以用 Range 直接跳。
 *
 * 口径与 LQW-143 相同:只信解码器实际会走的数据。文件头自报的总时长(EBML
 * Duration、STREAMINFO 总样本数、avih 总帧数、Ogg granule…)只能与走出来的值
 * 取大,不能单独作数。
 *
 * - **MP3**:跳过 ID3v2,逐帧走帧头,帧间垃圾按解码器做法重同步。
 * - **AAC(ADTS)**:同上,每帧 1024 样本 × 块数 ÷ 采样率。
 * - **FLAC**:STREAMINFO 取采样率与总样本数;逐帧找同步码并校验帧头
 *   CRC-8,累加 block size;与总样本数取大。
 * - **Ogg**:逐页走,按流号分流。Opus 按逐包 TOC 求样本数之和(48kHz,减
 *   pre-skip),与最大 granule 取大;Vorbis / FLAC-in-Ogg 取最大 granule ÷ 采样率。
 * - **EBML(webm / weba / mkv)**:流式走 Segment → Cluster,兼容未知长度元素
 *   (Chrome MediaRecorder 的 Segment 与 Cluster 都是未知长度,没有 Duration
 *   也没有 Cues)。每轨末端 = (Cluster Timecode + 块相对时间码 + 块时长) ×
 *   TimecodeScale;Opus 轨另按逐包 TOC 求样本数;与 Info.Duration 取大。
 * - **AVI**:按 movi 与 idx1 里视频流的块数(取大)× dwScale ÷ dwRate;与
 *   avih 的 dwTotalFrames × dwMicroSecPerFrame 取大。
 *
 * 分片 MP4 的走读器在 media-duration-probe.ts(与 moov 解析同处)。
 */

// ---------------------------------------------------------------------------
// 字节工具
// ---------------------------------------------------------------------------

export const fourcc = (buf: Uint8Array, at: number): string =>
  String.fromCharCode(buf[at], buf[at + 1], buf[at + 2], buf[at + 3]);

export const u16 = (buf: Uint8Array, at: number): number =>
  (buf[at] << 8) | buf[at + 1];

export const u32 = (buf: Uint8Array, at: number): number =>
  ((buf[at] << 24) >>> 0) +
  (buf[at + 1] << 16) +
  (buf[at + 2] << 8) +
  buf[at + 3];

export const u64 = (buf: Uint8Array, at: number): number =>
  u32(buf, at) * 0x1_0000_0000 + u32(buf, at + 4);

export const u16le = (buf: Uint8Array, at: number): number =>
  buf[at] | (buf[at + 1] << 8);

export const u32le = (buf: Uint8Array, at: number): number =>
  (buf[at] | (buf[at + 1] << 8) | (buf[at + 2] << 16)) +
  buf[at + 3] * 0x100_0000;

const EMPTY = new Uint8Array(0);

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  if (a.length === 0) return b;
  if (b.length === 0) return a;
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

/** ID3v2 标签总长(含头与可选 footer);不是 ID3v2 回 0。 */
export function id3v2Length(buf: Uint8Array, at: number): number {
  if (at + 10 > buf.length) return 0;
  if (buf[at] !== 0x49 || buf[at + 1] !== 0x44 || buf[at + 2] !== 0x33) {
    return 0;
  }
  const size =
    ((buf[at + 6] & 0x7f) << 21) |
    ((buf[at + 7] & 0x7f) << 14) |
    ((buf[at + 8] & 0x7f) << 7) |
    (buf[at + 9] & 0x7f);
  const footer = (buf[at + 5] & 0x10) !== 0 ? 10 : 0;
  return 10 + size + footer;
}

// ---------------------------------------------------------------------------
// 推式走读器基类
// ---------------------------------------------------------------------------

/** 单个待解析单元的余量上限:超了说明结构不对,按解析失败收口。 */
const DEFAULT_MAX_CARRY = 2 * 1024 * 1024;

export abstract class StreamWalker {
  private carry: Uint8Array = EMPTY;
  private skipBytes = 0;
  /** 本次 consume 的 buf[0] 在文件里的绝对偏移。 */
  protected offset = 0;
  /** 结构坏到走不下去;`result()` 应回 null。 */
  protected broken = false;
  /** 已经拿到结论,后面的字节不必再读。 */
  protected finished = false;
  /** 单个待解析单元最多攒多少字节;超了按解析失败。 */
  protected maxCarry = DEFAULT_MAX_CARRY;

  /**
   * 解析 `buf`(从绝对偏移 `this.offset` 起)。返回消耗的字节数;消耗之后还要
   * 跳过的正文用 `this.skip(n)` 登记。返回 0 且没登记跳过 = 需要更多字节。
   * `eof` 为 true 时后面没有字节了。
   */
  protected abstract consume(buf: Uint8Array, eof: boolean): number;

  /** 走完之后的秒数;量不出回 null。 */
  abstract result(): number | null;

  protected skip(n: number): void {
    if (n > 0) this.skipBytes += n;
  }

  push(chunk: Uint8Array): void {
    this.run(chunk, false);
  }

  end(): void {
    this.run(EMPTY, true);
  }

  /** 不再需要更多字节(已坏 / 已有结论)。 */
  done(): boolean {
    return this.broken || this.finished;
  }

  /** 还欠着多少字节要跳过(抓取层可用 Range 直接跳)。 */
  pendingSkip(): number {
    return this.carry.length === 0 ? this.skipBytes : 0;
  }

  /** 抓取层已经用 Range 跳过了 n 字节(n ≤ pendingSkip())。 */
  jumped(n: number): void {
    this.skipBytes -= n;
    this.offset += n;
  }

  private run(chunk: Uint8Array, eof: boolean): void {
    if (this.done()) return;
    let buf = concat(this.carry, chunk);
    for (;;) {
      if (this.skipBytes > 0) {
        const take = Math.min(this.skipBytes, buf.length);
        this.skipBytes -= take;
        this.offset += take;
        buf = buf.subarray(take);
        if (this.skipBytes > 0) break;
      }
      if (this.done()) {
        buf = EMPTY;
        break;
      }
      if (buf.length === 0 && !eof) break;
      const used = this.consume(buf, eof);
      this.offset += used;
      buf = buf.subarray(used);
      if (used === 0 && this.skipBytes === 0) break;
    }
    this.carry = buf.length > 0 ? buf.slice() : EMPTY;
    if (this.carry.length > this.maxCarry) {
      this.broken = true;
      this.carry = EMPTY;
    }
  }
}

/** 纯函数用:把整段字节喂给走读器,回秒数。 */
export function walkBuffer(walker: StreamWalker, bytes: Uint8Array): number | null {
  walker.push(bytes);
  walker.end();
  return walker.result();
}

// ---------------------------------------------------------------------------
// MP3(逐帧走)
// ---------------------------------------------------------------------------

const MPEG1_L3_KBPS = [
  0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0,
];
const MPEG2_L3_KBPS = [
  0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0,
];
const MP3_SAMPLE_RATES: Record<number, number[]> = {
  3: [44100, 48000, 32000, 0], // MPEG1
  2: [22050, 24000, 16000, 0], // MPEG2
  0: [11025, 12000, 8000, 0], // MPEG2.5
};

interface AudioFrame {
  length: number;
  samples: number;
  sampleRate: number;
}

/** Layer III 帧头;非法(含 free-format)回 null。 */
export function mp3FrameAt(buf: Uint8Array, at: number): AudioFrame | null {
  if (at + 4 > buf.length) return null;
  if (buf[at] !== 0xff || (buf[at + 1] & 0xe0) !== 0xe0) return null;
  const version = (buf[at + 1] >> 3) & 0x03;
  const layer = (buf[at + 1] >> 1) & 0x03;
  if (version === 1 || layer !== 1) return null;
  const bitrateIndex = (buf[at + 2] >> 4) & 0x0f;
  const rateIndex = (buf[at + 2] >> 2) & 0x03;
  const padding = (buf[at + 2] >> 1) & 0x01;
  const kbps = (version === 3 ? MPEG1_L3_KBPS : MPEG2_L3_KBPS)[bitrateIndex];
  const sampleRate = MP3_SAMPLE_RATES[version][rateIndex];
  if (!kbps || !sampleRate) return null;
  const length =
    Math.floor(((version === 3 ? 144 : 72) * kbps * 1000) / sampleRate) +
    padding;
  if (length < 4) return null;
  return { length, samples: version === 3 ? 1152 : 576, sampleRate };
}

const ADTS_SAMPLE_RATES = [
  96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025,
  8000, 7350, 0, 0, 0,
];

/** ADTS 帧头(7 字节,带 CRC 为 9);非法回 null。 */
export function adtsFrameAt(buf: Uint8Array, at: number): AudioFrame | null {
  if (at + 7 > buf.length) return null;
  if (buf[at] !== 0xff || (buf[at + 1] & 0xf6) !== 0xf0) return null;
  const protectionAbsent = buf[at + 1] & 0x01;
  const sampleRate = ADTS_SAMPLE_RATES[(buf[at + 2] >> 2) & 0x0f];
  if (!sampleRate) return null;
  const length =
    ((buf[at + 3] & 0x03) << 11) | (buf[at + 4] << 3) | (buf[at + 5] >> 5);
  if (length < (protectionAbsent ? 7 : 9)) return null;
  const blocks = (buf[at + 6] & 0x03) + 1;
  return { length, samples: 1024 * blocks, sampleRate };
}

/**
 * 帧头逐帧走(MP3 / ADTS 共用):开头的 ID3v2 跳过;失步时(尾标签、帧间垃圾)
 * 像解码器一样往后一个字节一个字节找同步,找回的第一帧要求下一帧也合法。
 */
class FrameHeaderWalker extends StreamWalker {
  private leadingTags = true;
  private synced = false;
  private seconds = 0;
  private frames = 0;

  constructor(
    private readonly frameAt: (buf: Uint8Array, at: number) => AudioFrame | null,
    private readonly headerBytes: number
  ) {
    super();
  }

  protected consume(buf: Uint8Array, eof: boolean): number {
    if (this.leadingTags) {
      if (buf.length < 10 && !eof) return 0;
      const tag = id3v2Length(buf, 0);
      if (tag > 0) {
        this.skip(tag);
        return 0;
      }
      this.leadingTags = false;
    }
    let at = 0;
    while (at + this.headerBytes <= buf.length) {
      let frame = this.frameAt(buf, at);
      if (frame && !this.synced) {
        const next = at + frame.length;
        if (next + this.headerBytes > buf.length) {
          if (!eof) return at; // 等下一帧的帧头来确认
        } else if (!this.frameAt(buf, next)) {
          frame = null;
        }
      }
      if (!frame) {
        this.synced = false;
        at += 1;
        continue;
      }
      this.seconds += frame.samples / frame.sampleRate;
      this.frames += 1;
      this.synced = true;
      if (at + frame.length <= buf.length) {
        at += frame.length;
      } else {
        this.skip(at + frame.length - buf.length);
        return buf.length;
      }
    }
    return eof ? buf.length : at;
  }

  result(): number | null {
    return this.broken || this.frames === 0 ? null : this.seconds;
  }
}

export const createMp3Walker = (): StreamWalker =>
  new FrameHeaderWalker(mp3FrameAt, 4);

export const createAdtsWalker = (): StreamWalker =>
  new FrameHeaderWalker(adtsFrameAt, 7);

/**
 * 整个 MP3 文件逐帧累计秒数。不读 Xing / Info(那是自报数,能伪造)——
 * Xing 帧本身也是一个合法帧,按一帧计(多出 ≤ 0.03 秒,容差内)。
 * 一帧都没走到回 null。
 */
export function mp3FrameWalkSeconds(buf: Uint8Array): number | null {
  return walkBuffer(createMp3Walker(), buf);
}

/** 整段 ADTS 逐帧累计秒数;一帧都没走到回 null。 */
export function adtsFrameWalkSeconds(buf: Uint8Array): number | null {
  return walkBuffer(createAdtsWalker(), buf);
}

// ---------------------------------------------------------------------------
// FLAC
// ---------------------------------------------------------------------------

const CRC8_TABLE = (() => {
  const table = new Uint8Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = c & 0x80 ? ((c << 1) ^ 0x07) & 0xff : (c << 1) & 0xff;
    }
    table[i] = c;
  }
  return table;
})();

export function crc8(buf: Uint8Array, from: number, to: number): number {
  let crc = 0;
  for (let i = from; i < to; i += 1) crc = CRC8_TABLE[crc ^ buf[i]];
  return crc;
}

const FLAC_RATES = [
  0, 88200, 176400, 192000, 8000, 16000, 22050, 24000, 32000, 44100, 48000,
  96000,
];

/** 帧头最长:2 同步 + 2 + 7 UTF-8 + 2 块长 + 2 采样率 + 1 CRC。 */
const FLAC_MAX_HEADER = 16;

export interface FlacFrameHeader {
  blockSize: number;
  sampleRate: number;
  headerLength: number;
  /** 同一条流里恒定的字段(分块策略 / 声道数 / 位深码),拿来筛假同步。 */
  shape: number;
}

/** 在 `at` 处解一个 FLAC 帧头(含 CRC-8 校验);不是回 null。 */
export function flacFrameHeaderAt(
  buf: Uint8Array,
  at: number,
  streamRate: number
): FlacFrameHeader | null {
  if (at + 5 > buf.length) return null;
  if (buf[at] !== 0xff || (buf[at + 1] & 0xfe) !== 0xf8) return null;
  const blockCode = buf[at + 2] >> 4;
  const rateCode = buf[at + 2] & 0x0f;
  const channelCode = buf[at + 3] >> 4;
  const sizeCode = (buf[at + 3] >> 1) & 0x07;
  if (blockCode === 0 || rateCode === 15 || channelCode > 10) return null;
  if (sizeCode === 3 || (buf[at + 3] & 0x01) !== 0) return null;
  let p = at + 4;
  const first = buf[p];
  let extra: number;
  if (first < 0x80) extra = 0;
  else if ((first & 0xe0) === 0xc0) extra = 1;
  else if ((first & 0xf0) === 0xe0) extra = 2;
  else if ((first & 0xf8) === 0xf0) extra = 3;
  else if ((first & 0xfc) === 0xf8) extra = 4;
  else if ((first & 0xfe) === 0xfc) extra = 5;
  else if (first === 0xfe) extra = 6;
  else return null;
  if (p + 1 + extra > buf.length) return null;
  for (let k = 1; k <= extra; k += 1) {
    if ((buf[p + k] & 0xc0) !== 0x80) return null;
  }
  p += 1 + extra;
  let blockSize: number;
  if (blockCode === 1) blockSize = 192;
  else if (blockCode <= 5) blockSize = 576 << (blockCode - 2);
  else if (blockCode === 6) {
    if (p + 1 > buf.length) return null;
    blockSize = buf[p] + 1;
    p += 1;
  } else if (blockCode === 7) {
    if (p + 2 > buf.length) return null;
    blockSize = u16(buf, p) + 1;
    p += 2;
  } else blockSize = 256 << (blockCode - 8);
  let sampleRate: number;
  if (rateCode === 0) sampleRate = streamRate;
  else if (rateCode <= 11) sampleRate = FLAC_RATES[rateCode];
  else if (rateCode === 12) {
    if (p + 1 > buf.length) return null;
    sampleRate = buf[p] * 1000;
    p += 1;
  } else {
    if (p + 2 > buf.length) return null;
    sampleRate = u16(buf, p) * (rateCode === 14 ? 10 : 1);
    p += 2;
  }
  if (!sampleRate || p + 1 > buf.length) return null;
  if (crc8(buf, at, p) !== buf[p]) return null;
  const channels = channelCode < 8 ? channelCode + 1 : 2;
  return {
    blockSize,
    sampleRate,
    headerLength: p + 1 - at,
    shape: ((buf[at + 1] & 0x01) << 8) | (channels << 3) | sizeCode,
  };
}

class FlacWalker extends StreamWalker {
  private stage: 'tags' | 'magic' | 'meta' | 'frames' = 'tags';
  private streamRate = 0;
  private totalSamples = 0;
  private frameSeconds = 0;
  private frames = 0;
  private shape: number | null = null;

  protected consume(buf: Uint8Array, eof: boolean): number {
    if (this.stage === 'tags') {
      if (buf.length < 10 && !eof) return 0;
      const tag = id3v2Length(buf, 0);
      if (tag > 0) {
        this.skip(tag);
        return 0;
      }
      this.stage = 'magic';
    }
    if (this.stage === 'magic') {
      if (buf.length < 4) {
        if (eof) this.broken = true;
        return 0;
      }
      if (fourcc(buf, 0) !== 'fLaC') {
        this.broken = true;
        return 0;
      }
      this.stage = 'meta';
      return 4;
    }
    if (this.stage === 'meta') {
      if (buf.length < 4) {
        if (eof) this.broken = true;
        return 0;
      }
      const last = (buf[0] & 0x80) !== 0;
      const type = buf[0] & 0x7f;
      const length = (buf[1] << 16) | (buf[2] << 8) | buf[3];
      if (type !== 0) {
        if (last) this.stage = 'frames';
        this.skip(length);
        return 4;
      }
      if (length < 18) {
        this.broken = true;
        return 0;
      }
      if (buf.length < 4 + 18) {
        if (eof) this.broken = true;
        return 0;
      }
      const s = 4;
      this.streamRate = (buf[s + 10] << 12) | (buf[s + 11] << 4) | (buf[s + 12] >> 4);
      this.totalSamples = (buf[s + 13] & 0x0f) * 0x1_0000_0000 + u32(buf, s + 14);
      if (last) this.stage = 'frames';
      this.skip(length - 18);
      return 4 + 18;
    }
    // 逐帧找同步码:帧长不在帧头里(要解子帧才知道),所以每个候选位置都验。
    let at = 0;
    for (;;) {
      const i = buf.indexOf(0xff, at);
      if (i < 0) return buf.length;
      if (i + FLAC_MAX_HEADER > buf.length && !eof) return i;
      const header = flacFrameHeaderAt(buf, i, this.streamRate);
      if (header && (this.shape === null || header.shape === this.shape)) {
        this.shape = header.shape;
        this.frameSeconds += header.blockSize / header.sampleRate;
        this.frames += 1;
        at = i + header.headerLength;
      } else {
        at = i + 1;
      }
    }
  }

  result(): number | null {
    if (this.broken) return null;
    const declared = this.streamRate > 0 ? this.totalSamples / this.streamRate : 0;
    const best = Math.max(this.frameSeconds, declared);
    return this.frames > 0 || declared > 0 ? best : null;
  }
}

export const createFlacWalker = (): StreamWalker => new FlacWalker();

export function flacDurationSeconds(buf: Uint8Array): number | null {
  return walkBuffer(createFlacWalker(), buf);
}

// ---------------------------------------------------------------------------
// Opus 包样本数(Ogg 与 EBML 共用)
// ---------------------------------------------------------------------------

/** 按 TOC 字节(RFC 6716 §3.1)算一个 Opus 包在 48kHz 下的样本数。 */
export function opusPacketSamples(
  toc: number,
  second: number | undefined,
  length: number
): number {
  if (length < 1) return 0;
  const config = toc >> 3;
  let frameSamples: number;
  if (config < 12) frameSamples = [480, 960, 1920, 2880][config & 3];
  else if (config < 16) frameSamples = [480, 960][config & 1];
  else frameSamples = [120, 240, 480, 960][config & 3];
  const code = toc & 0x03;
  let frames: number;
  if (code === 0) frames = 1;
  else if (code === 1 || code === 2) frames = 2;
  else {
    if (length < 2 || second === undefined) return 0;
    frames = second & 0x3f;
  }
  const samples = frames * frameSamples;
  // 超过 120ms 的包解码器直接拒,不计。
  return samples > 5760 ? 0 : samples;
}

// ---------------------------------------------------------------------------
// Ogg
// ---------------------------------------------------------------------------

interface OggStream {
  kind: 'unknown' | 'opus' | 'vorbis' | 'flac';
  rate: number;
  preSkip: number;
  packetIndex: number;
  inPacket: boolean;
  packetLength: number;
  head: number[];
  opusSamples: number;
  maxGranule: number;
}

/** BOS 包要多收一些字节认编码;之后每包只要 TOC 与第二个字节。 */
const OGG_ID_HEADER_BYTES = 64;

class OggWalker extends StreamWalker {
  private readonly streams = new Map<number, OggStream>();

  protected consume(buf: Uint8Array, eof: boolean): number {
    let at = 0;
    for (;;) {
      if (at + 27 > buf.length) return eof ? buf.length : at;
      if (fourcc(buf, at) !== 'OggS' || buf[at + 4] !== 0) {
        // 失步:像 libogg 一样往后找下一个捕获码。
        const next = findOggS(buf, at + 1);
        if (next < 0) return eof ? buf.length : Math.max(at, buf.length - 3);
        at = next;
        continue;
      }
      const segments = buf[at + 26];
      if (at + 27 + segments > buf.length) return eof ? buf.length : at;
      let bodyLength = 0;
      for (let k = 0; k < segments; k += 1) bodyLength += buf[at + 27 + k];
      const pageEnd = at + 27 + segments + bodyLength;
      if (pageEnd > buf.length) return eof ? buf.length : at;
      this.readPage(buf, at, segments);
      at = pageEnd;
    }
  }

  private readPage(buf: Uint8Array, at: number, segments: number): void {
    const headerType = buf[at + 5];
    const granuleLo = u32le(buf, at + 6);
    const granuleHi = u32le(buf, at + 10);
    const serial = u32le(buf, at + 14);
    let stream = this.streams.get(serial);
    if (!stream || (headerType & 0x02) !== 0) {
      stream = {
        kind: 'unknown',
        rate: 0,
        preSkip: 0,
        packetIndex: 0,
        inPacket: false,
        packetLength: 0,
        head: [],
        opusSamples: 0,
        maxGranule: 0,
      };
      this.streams.set(serial, stream);
    }
    // 页首不是续包:上一页没收尾的包作废(解码器同样丢)。
    if ((headerType & 0x01) === 0) stream.inPacket = false;
    let pos = at + 27 + segments;
    for (let k = 0; k < segments; k += 1) {
      const lacing = buf[at + 27 + k];
      if (!stream.inPacket) {
        stream.inPacket = true;
        stream.packetLength = 0;
        stream.head = [];
      }
      const want = (stream.packetIndex === 0 ? OGG_ID_HEADER_BYTES : 2) - stream.head.length;
      for (let b = 0; b < Math.min(want, lacing); b += 1) stream.head.push(buf[pos + b]);
      stream.packetLength += lacing;
      pos += lacing;
      if (lacing < 255) {
        this.finishPacket(stream);
        stream.inPacket = false;
      }
    }
    const noPacketEnds = granuleLo === 0xffffffff && granuleHi === 0xffffffff;
    if (!noPacketEnds) {
      const granule = granuleHi * 0x1_0000_0000 + granuleLo;
      if (granule > stream.maxGranule) stream.maxGranule = granule;
    }
  }

  private finishPacket(stream: OggStream): void {
    const head = Uint8Array.from(stream.head);
    if (stream.packetIndex === 0) {
      if (head.length >= 19 && fourcc(head, 0) === 'Opus' && fourcc(head, 4) === 'Head') {
        stream.kind = 'opus';
        stream.rate = 48000;
        stream.preSkip = u16le(head, 10);
      } else if (head.length >= 16 && head[0] === 0x01 && fourcc(head, 1) === 'vorb') {
        stream.kind = 'vorbis';
        stream.rate = u32le(head, 12);
      } else if (head.length >= 30 && head[0] === 0x7f && fourcc(head, 1) === 'FLAC') {
        stream.kind = 'flac';
        stream.rate = (head[27] << 12) | (head[28] << 4) | (head[29] >> 4);
      }
    } else if (stream.kind === 'opus' && stream.packetIndex >= 2) {
      stream.opusSamples += opusPacketSamples(head[0], head[1], stream.packetLength);
    }
    stream.packetIndex += 1;
  }

  result(): number | null {
    if (this.broken) return null;
    let best: number | null = null;
    for (const stream of this.streams.values()) {
      if (stream.kind === 'unknown' || stream.rate <= 0) continue;
      let seconds: number;
      if (stream.kind === 'opus') {
        // granule 含 pre-skip;解码输出 = 包样本之和 − pre-skip。两者取大。
        const samples = Math.max(stream.opusSamples, stream.maxGranule);
        seconds = Math.max(0, samples - stream.preSkip) / 48000;
      } else {
        seconds = stream.maxGranule / stream.rate;
      }
      if (best === null || seconds > best) best = seconds;
    }
    return best !== null && best > 0 ? best : null;
  }
}

function findOggS(buf: Uint8Array, from: number): number {
  let at = from;
  for (;;) {
    const i = buf.indexOf(0x4f, at);
    if (i < 0 || i + 4 > buf.length) return -1;
    if (buf[i + 1] === 0x67 && buf[i + 2] === 0x67 && buf[i + 3] === 0x53) return i;
    at = i + 1;
  }
}

export const createOggWalker = (): StreamWalker => new OggWalker();

export function oggDurationSeconds(buf: Uint8Array): number | null {
  return walkBuffer(createOggWalker(), buf);
}

// ---------------------------------------------------------------------------
// EBML(webm / weba / mkv)
// ---------------------------------------------------------------------------

const EBML_HEADER = 0x1a45dfa3;
const SEGMENT = 0x18538067;
const INFO = 0x1549a966;
const TRACKS = 0x1654ae6b;
const TRACK_ENTRY = 0xae;
const CLUSTER = 0x1f43b675;
const BLOCK_GROUP = 0xa0;
const SIMPLE_BLOCK = 0xa3;
const BLOCK = 0xa1;
const BLOCK_DURATION = 0x9b;
const CLUSTER_TIMECODE = 0xe7;
const TIMECODE_SCALE = 0x2ad7b1;
const INFO_DURATION = 0x4489;
const TRACK_NUMBER = 0xd7;
const CODEC_ID = 0x86;
const CODEC_PRIVATE = 0x63a2;
const DEFAULT_DURATION = 0x23e383;

/** 我们要往里走的主元素。 */
const EBML_MASTERS = new Set([SEGMENT, INFO, TRACKS, TRACK_ENTRY, CLUSTER, BLOCK_GROUP]);

/** Segment 的直接子元素:未知长度的 Cluster 遇到它们就算结束。 */
const SEGMENT_CHILDREN = new Set([
  0x114d9b74, // SeekHead
  INFO,
  TRACKS,
  CLUSTER,
  0x1c53bb6b, // Cues
  0x1043a770, // Chapters
  0x1254c367, // Tags
  0x1941a469, // Attachments
]);

/** 需要读正文的叶子(都很小)。 */
const EBML_LEAVES = new Set([
  CLUSTER_TIMECODE,
  BLOCK_DURATION,
  TIMECODE_SCALE,
  INFO_DURATION,
  TRACK_NUMBER,
  CODEC_ID,
  CODEC_PRIVATE,
  DEFAULT_DURATION,
]);

const EBML_MAX_LEAF_BYTES = 64 * 1024;
/** Opus 块要读整块数 TOC;更大的块只读块头。 */
const EBML_MAX_OPUS_BLOCK_BYTES = 512 * 1024;
/** 块头:轨号 vint(≤8)+ 2 字节相对时间码 + 1 字节标志 + 1 字节 lace 数。 */
const EBML_BLOCK_HEAD_BYTES = 12;

interface EbmlTrack {
  codec: string | null;
  defaultDurationNs: number;
  preSkip: number;
  opusSamples: number;
  endNs: number;
  blocks: number;
}

type EbmlHeader =
  | { kind: 'need' }
  | { kind: 'bad' }
  | { kind: 'ok'; id: number; size: number | null; headerLength: number };

function readEbmlHeader(buf: Uint8Array, at: number): EbmlHeader {
  if (at >= buf.length) return { kind: 'need' };
  const first = buf[at];
  let idLength = 1;
  while (idLength <= 4 && (first & (0x80 >> (idLength - 1))) === 0) idLength += 1;
  if (idLength > 4) return { kind: 'bad' };
  if (at + idLength >= buf.length) return { kind: 'need' };
  let id = 0;
  for (let k = 0; k < idLength; k += 1) id = id * 256 + buf[at + k];
  const sizeAt = at + idLength;
  const sizeFirst = buf[sizeAt];
  let sizeLength = 1;
  while (sizeLength <= 8 && (sizeFirst & (0x80 >> (sizeLength - 1))) === 0) {
    sizeLength += 1;
  }
  if (sizeLength > 8) return { kind: 'bad' };
  if (sizeAt + sizeLength > buf.length) return { kind: 'need' };
  let size = sizeFirst & (0xff >> sizeLength);
  let allOnes = size === 0xff >> sizeLength;
  for (let k = 1; k < sizeLength; k += 1) {
    const byte = buf[sizeAt + k];
    size = size * 256 + byte;
    if (byte !== 0xff) allOnes = false;
  }
  return {
    kind: 'ok',
    id,
    size: allOnes ? null : size,
    headerLength: idLength + sizeLength,
  };
}

function readUint(buf: Uint8Array): number {
  let value = 0;
  for (const byte of buf.subarray(0, 8)) value = value * 256 + byte;
  return value;
}

function readFloat(buf: Uint8Array): number {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (buf.length === 4) return view.getFloat32(0);
  if (buf.length === 8) return view.getFloat64(0);
  return 0;
}

/** 块正文里的 vint(轨号):回 [值, 长度];非法回 null。 */
function readVint(buf: Uint8Array, at: number): [number, number] | null {
  if (at >= buf.length) return null;
  const first = buf[at];
  let length = 1;
  while (length <= 8 && (first & (0x80 >> (length - 1))) === 0) length += 1;
  if (length > 8 || at + length > buf.length) return null;
  let value = first & (0xff >> length);
  for (let k = 1; k < length; k += 1) value = value * 256 + buf[at + k];
  return [value, length];
}

/** 块里各帧的边界 [起点…, 终点](按 lacing 拆);拆不开回 null。 */
function laceFrameStarts(body: Uint8Array, dataAt: number, lacing: number): number[] | null {
  if (lacing === 0) return [dataAt, body.length];
  if (dataAt >= body.length) return null;
  const count = body[dataAt] + 1;
  let p = dataAt + 1;
  const sizes: number[] = [];
  if (lacing === 1) {
    // Xiph
    for (let f = 0; f < count - 1; f += 1) {
      let size = 0;
      for (;;) {
        if (p >= body.length) return null;
        const b = body[p++];
        size += b;
        if (b < 255) break;
      }
      sizes.push(size);
    }
  } else if (lacing === 3) {
    // EBML
    const firstSize = readVint(body, p);
    if (!firstSize) return null;
    sizes.push(firstSize[0]);
    p += firstSize[1];
    for (let f = 1; f < count - 1; f += 1) {
      const raw = readVint(body, p);
      if (!raw) return null;
      const bias = 2 ** (7 * raw[1] - 1) - 1;
      sizes.push(sizes[f - 1] + raw[0] - bias);
      p += raw[1];
    }
  } else {
    // fixed
    const each = Math.floor((body.length - p) / count);
    for (let f = 0; f < count - 1; f += 1) sizes.push(each);
  }
  const starts: number[] = [];
  let at = p;
  for (const size of sizes) {
    if (size < 0) return null;
    starts.push(at);
    at += size;
  }
  starts.push(at, body.length);
  return at <= body.length ? starts : null;
}

interface EbmlOpen {
  id: number;
  end: number | null;
}

class EbmlWalker extends StreamWalker {
  private readonly stack: EbmlOpen[] = [];
  private readonly tracks = new Map<number, EbmlTrack>();
  private timecodeScale = 1_000_000;
  private infoDuration = 0;
  private clusterTimecode = 0;
  private pendingTrack: { number?: number; codec?: string; defaultDurationNs?: number; preSkip?: number } | null =
    null;
  private group: { track?: EbmlTrack; startNs?: number; durationTicks?: number } | null = null;
  private sawSegment = false;

  private track(number: number): EbmlTrack {
    let track = this.tracks.get(number);
    if (!track) {
      track = { codec: null, defaultDurationNs: 0, preSkip: 0, opusSamples: 0, endNs: 0, blocks: 0 };
      this.tracks.set(number, track);
    }
    return track;
  }

  private open(id: number, end: number | null): void {
    this.stack.push({ id, end });
    if (id === SEGMENT) this.sawSegment = true;
    if (id === TRACK_ENTRY) this.pendingTrack = {};
    if (id === CLUSTER) this.clusterTimecode = 0;
    if (id === BLOCK_GROUP) this.group = {};
  }

  private close(): void {
    const top = this.stack.pop();
    if (!top) return;
    if (top.id === TRACK_ENTRY && this.pendingTrack?.number !== undefined) {
      const track = this.track(this.pendingTrack.number);
      if (this.pendingTrack.codec !== undefined) track.codec = this.pendingTrack.codec;
      if (this.pendingTrack.defaultDurationNs !== undefined) {
        track.defaultDurationNs = this.pendingTrack.defaultDurationNs;
      }
      if (this.pendingTrack.preSkip !== undefined) track.preSkip = this.pendingTrack.preSkip;
      this.pendingTrack = null;
    }
    if (top.id === BLOCK_GROUP) this.group = null;
  }

  /** 已知长度且走到头的主元素出栈。 */
  private closeEnded(abs: number): void {
    while (this.stack.length > 0) {
      const top = this.stack[this.stack.length - 1];
      if (top.end === null || abs < top.end) break;
      this.close();
    }
  }

  /** 未知长度的主元素:遇到不可能是它子元素的 ID 就结束。 */
  private closeUnknownFor(id: number): void {
    while (this.stack.length > 0) {
      const top = this.stack[this.stack.length - 1];
      if (top.end !== null) break;
      const endsHere =
        id === EBML_HEADER ||
        id === SEGMENT ||
        (top.id !== SEGMENT && SEGMENT_CHILDREN.has(id));
      if (!endsHere) break;
      this.close();
    }
  }

  private noteBlockEnd(track: EbmlTrack, startNs: number, durationNs: number): void {
    track.blocks += 1;
    const end = startNs + Math.max(0, durationNs);
    if (end > track.endNs) track.endNs = end;
  }

  private readBlock(body: Uint8Array, fullBody: boolean, inGroup: boolean): void {
    const trackVint = readVint(body, 0);
    if (!trackVint) return;
    const [number, vintLength] = trackVint;
    const headAt = vintLength;
    if (headAt + 3 > body.length) return;
    let relative = u16(body, headAt);
    if (relative >= 0x8000) relative -= 0x10000;
    const flags = body[headAt + 2];
    const lacing = (flags >> 1) & 0x03;
    const dataAt = headAt + 3;
    const frames = lacing === 0 ? 1 : dataAt < body.length ? body[dataAt] + 1 : 1;
    const track = this.track(number);
    const startNs = (this.clusterTimecode + relative) * this.timecodeScale;

    if (track.codec === 'A_OPUS' && fullBody) {
      const starts = laceFrameStarts(body, dataAt, lacing);
      if (starts) {
        for (let f = 0; f < starts.length - 1; f += 1) {
          const at = starts[f];
          const length = starts[f + 1] - at;
          if (length > 0) {
            track.opusSamples += opusPacketSamples(body[at], body[at + 1], length);
          }
        }
      }
    }

    if (inGroup && this.group) {
      this.group.track = track;
      this.group.startNs = startNs;
      const duration =
        this.group.durationTicks !== undefined
          ? this.group.durationTicks * this.timecodeScale
          : frames * track.defaultDurationNs;
      this.noteBlockEnd(track, startNs, duration);
    } else {
      this.noteBlockEnd(track, startNs, frames * track.defaultDurationNs);
    }
  }

  private readLeaf(id: number, body: Uint8Array): void {
    switch (id) {
      case TIMECODE_SCALE: {
        const scale = readUint(body);
        if (scale > 0) this.timecodeScale = scale;
        break;
      }
      case INFO_DURATION: {
        const duration = readFloat(body);
        if (Number.isFinite(duration) && duration > this.infoDuration) {
          this.infoDuration = duration;
        }
        break;
      }
      case CLUSTER_TIMECODE:
        this.clusterTimecode = readUint(body);
        break;
      case BLOCK_DURATION:
        if (this.group) {
          this.group.durationTicks = readUint(body);
          if (this.group.track && this.group.startNs !== undefined) {
            this.noteBlockEnd(
              this.group.track,
              this.group.startNs,
              this.group.durationTicks * this.timecodeScale
            );
            this.group.track.blocks -= 1; // 同一块不重复计数
          }
        }
        break;
      case TRACK_NUMBER:
        if (this.pendingTrack) this.pendingTrack.number = readUint(body);
        break;
      case CODEC_ID:
        if (this.pendingTrack) {
          this.pendingTrack.codec = String.fromCharCode(...body).replace(/\0+$/, '');
        }
        break;
      case CODEC_PRIVATE:
        if (
          this.pendingTrack &&
          body.length >= 12 &&
          fourcc(body, 0) === 'Opus' &&
          fourcc(body, 4) === 'Head'
        ) {
          this.pendingTrack.preSkip = u16le(body, 10);
        }
        break;
      case DEFAULT_DURATION:
        if (this.pendingTrack) this.pendingTrack.defaultDurationNs = readUint(body);
        break;
    }
  }

  protected consume(buf: Uint8Array, eof: boolean): number {
    let at = 0;
    for (;;) {
      this.closeEnded(this.offset + at);
      if (at >= buf.length) return at;
      const header = readEbmlHeader(buf, at);
      if (header.kind === 'need') return eof ? buf.length : at;
      if (header.kind === 'bad') {
        // 失步:像 Matroska 解复用器一样往后找下一个 Cluster。
        const next = findCluster(buf, at + 1);
        while (this.stack.length > 0 && this.stack[this.stack.length - 1].id !== SEGMENT) {
          this.close();
        }
        if (next < 0) return eof ? buf.length : Math.max(at, buf.length - 3);
        at = next;
        continue;
      }
      const { id, size, headerLength } = header;
      this.closeUnknownFor(id);
      const bodyAt = at + headerLength;
      if (EBML_MASTERS.has(id)) {
        const end = size === null ? null : this.offset + bodyAt + size;
        this.open(id, end);
        at = bodyAt;
        continue;
      }
      if (size === null) {
        // 未知长度的叶子:走不下去。
        this.broken = true;
        return buf.length;
      }
      const isBlock = id === SIMPLE_BLOCK || id === BLOCK;
      let want = 0;
      if (isBlock) {
        want = Math.min(size, EBML_BLOCK_HEAD_BYTES);
        const vint = readVint(buf, bodyAt);
        if (vint && size <= EBML_MAX_OPUS_BLOCK_BYTES) {
          const track = this.tracks.get(vint[0]);
          if (track?.codec === 'A_OPUS') want = size;
        } else if (!vint && bodyAt + 8 > buf.length && !eof) {
          return at;
        }
      } else if (EBML_LEAVES.has(id) && size <= EBML_MAX_LEAF_BYTES) {
        want = size;
      }
      if (want > 0) {
        if (bodyAt + want > buf.length) {
          if (!eof) return at;
          return buf.length; // 文件在这个元素中间截断
        }
        const body = buf.subarray(bodyAt, bodyAt + want);
        if (isBlock) this.readBlock(body, want === size, id === BLOCK);
        else this.readLeaf(id, body);
      }
      const bodyEnd = bodyAt + size;
      if (bodyEnd <= buf.length) {
        at = bodyEnd;
        continue;
      }
      this.skip(bodyEnd - buf.length);
      return buf.length;
    }
  }

  result(): number | null {
    if (this.broken || !this.sawSegment) return null;
    let bestNs = this.infoDuration * this.timecodeScale;
    let blocks = 0;
    for (const track of this.tracks.values()) {
      blocks += track.blocks;
      bestNs = Math.max(bestNs, track.endNs);
      if (track.codec === 'A_OPUS' && track.opusSamples > 0) {
        const samples = Math.max(0, track.opusSamples - track.preSkip);
        bestNs = Math.max(bestNs, (samples / 48000) * 1e9);
      }
    }
    if (blocks === 0 && this.infoDuration <= 0) return null;
    return bestNs > 0 ? bestNs / 1e9 : null;
  }
}

function findCluster(buf: Uint8Array, from: number): number {
  let at = from;
  for (;;) {
    const i = buf.indexOf(0x1f, at);
    if (i < 0 || i + 4 > buf.length) return -1;
    if (buf[i + 1] === 0x43 && buf[i + 2] === 0xb6 && buf[i + 3] === 0x75) return i;
    at = i + 1;
  }
}

export const createEbmlWalker = (): StreamWalker => new EbmlWalker();

export function ebmlDurationSeconds(buf: Uint8Array): number | null {
  return walkBuffer(createEbmlWalker(), buf);
}

// ---------------------------------------------------------------------------
// AVI
// ---------------------------------------------------------------------------

interface AviStream {
  video: boolean;
  scale: number;
  rate: number;
  moviChunks: number;
  indexChunks: number;
}

class AviWalker extends StreamWalker {
  private readonly stack: { list: string; end: number }[] = [];
  private readonly streams: AviStream[] = [];
  private usPerFrame = 0;
  private totalFrames = 0;
  private sawRiff = false;
  /** idx1 剩余字节;> 0 时按 16 字节一条走索引项。 */
  private indexRemaining = 0;
  private indexPad = 0;

  private inList(list: string): boolean {
    return this.stack.some((entry) => entry.list === list);
  }

  private streamOfChunk(buf: Uint8Array, at: number): AviStream | null {
    const d0 = buf[at] - 0x30;
    const d1 = buf[at + 1] - 0x30;
    if (d0 < 0 || d0 > 9 || d1 < 0 || d1 > 9) return null;
    const kind = String.fromCharCode(buf[at + 2], buf[at + 3]);
    if (kind !== 'dc' && kind !== 'db') return null;
    const stream = this.streams[d0 * 10 + d1];
    return stream?.video ? stream : null;
  }

  protected consume(buf: Uint8Array, eof: boolean): number {
    let at = 0;
    for (;;) {
      if (this.indexRemaining > 0) {
        while (this.indexRemaining >= 16 && at + 16 <= buf.length) {
          const stream = this.streamOfChunk(buf, at);
          if (stream) stream.indexChunks += 1;
          at += 16;
          this.indexRemaining -= 16;
        }
        if (this.indexRemaining >= 16) return eof ? buf.length : at;
        const tail = this.indexRemaining + this.indexPad;
        this.indexRemaining = 0;
        this.indexPad = 0;
        if (at + tail > buf.length) {
          this.skip(at + tail - buf.length);
          return buf.length;
        }
        at += tail;
      }
      const abs = this.offset + at;
      while (this.stack.length > 0 && abs >= this.stack[this.stack.length - 1].end) {
        this.stack.pop();
      }
      if (at + 12 > buf.length) return eof ? buf.length : at;
      const id = fourcc(buf, at);
      const size = u32le(buf, at + 4);
      const padded = size + (size & 1);
      if (id === 'RIFF' || id === 'LIST') {
        const list = fourcc(buf, at + 8);
        const descend =
          (id === 'RIFF' && (list === 'AVI ' || list === 'AVIX')) ||
          (id === 'LIST' && ['hdrl', 'strl', 'movi', 'rec '].includes(list));
        if (id === 'RIFF') this.sawRiff = true;
        if (descend) {
          // RIFF 长度写 0(流式写出)按到文件尾。
          const end = size === 0 && id === 'RIFF' ? Number.MAX_SAFE_INTEGER : abs + 8 + padded;
          this.stack.push({ list, end });
          if (list === 'strl') {
            this.streams.push({ video: false, scale: 0, rate: 0, moviChunks: 0, indexChunks: 0 });
          }
          at += 12;
          continue;
        }
      } else if (id === 'avih' || id === 'strh') {
        if (at + 8 + 36 > buf.length) return eof ? buf.length : at;
        const s = at + 8;
        if (id === 'avih' && size >= 20) {
          this.usPerFrame = u32le(buf, s);
          this.totalFrames = u32le(buf, s + 16);
        } else if (id === 'strh' && size >= 36 && this.inList('strl')) {
          const stream = this.streams[this.streams.length - 1];
          if (stream) {
            stream.video = fourcc(buf, s) === 'vids';
            stream.scale = u32le(buf, s + 20);
            stream.rate = u32le(buf, s + 24);
          }
        }
      } else if (id === 'idx1') {
        this.indexRemaining = size;
        this.indexPad = size & 1;
        at += 8;
        continue;
      } else if (this.inList('movi')) {
        const stream = this.streamOfChunk(buf, at);
        if (stream) stream.moviChunks += 1;
      }
      const end = at + 8 + padded;
      if (end <= buf.length) {
        at = end;
        continue;
      }
      this.skip(end - buf.length);
      return buf.length;
    }
  }

  result(): number | null {
    if (this.broken || !this.sawRiff) return null;
    let best = (this.totalFrames * this.usPerFrame) / 1e6;
    for (const stream of this.streams) {
      if (!stream.video) continue;
      const frames = Math.max(stream.moviChunks, stream.indexChunks);
      if (stream.scale > 0 && stream.rate > 0) {
        best = Math.max(best, (frames * stream.scale) / stream.rate);
      } else if (this.usPerFrame > 0) {
        best = Math.max(best, (frames * this.usPerFrame) / 1e6);
      }
    }
    return best > 0 ? best : null;
  }
}

export const createAviWalker = (): StreamWalker => new AviWalker();

export function aviDurationSeconds(buf: Uint8Array): number | null {
  return walkBuffer(createAviWalker(), buf);
}
