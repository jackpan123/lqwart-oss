/**
 * 服务端输入媒体时长探针的补齐格式(LQW-144):webm / weba(EBML)、Ogg、FLAC、
 * AAC(ADTS)、AVI、分片 MP4。
 *
 * 钉死的几件事:
 *   1. 不信自报数:EBML Duration、Ogg granule、FLAC STREAMINFO、avih、mehd
 *      写小了都不影响,量出来的是解码器实际会走的长度;
 *   2. Chrome MediaRecorder 形状(未知长度的 Segment / Cluster,无 Duration、
 *      无 Cues)量得出,诚实文件不误伤;
 *   3. 流式:响应体切成碎块也量得一样;大段 mdat 用 Range 跳过;
 *   4. 坏字节量不出(回 ok:false);超封顶 too_large;挂住按超时收口。
 *
 * 夹具全部在这里手工拼字节,不入库二进制;fetch 注入。
 */
import { describe, expect, it } from 'vitest';

import {
  fragmentedMp4DurationSeconds,
  probeMediaDuration,
  type MediaDurationProbeOptions,
} from '@/shared/lib/media-duration-probe';
import {
  adtsFrameWalkSeconds,
  aviDurationSeconds,
  ebmlDurationSeconds,
  flacDurationSeconds,
  oggDurationSeconds,
} from '@/shared/lib/media-duration-walkers';

const MEDIA = 'https://media.example.com';

// ---------------------------------------------------------------- 字节构造
const ascii = (s: string) => Array.from(s, (c) => c.charCodeAt(0));
const be16 = (n: number) => [(n >>> 8) & 0xff, n & 0xff];
const be32 = (n: number) => [
  (n >>> 24) & 0xff,
  (n >>> 16) & 0xff,
  (n >>> 8) & 0xff,
  n & 0xff,
];
const le16 = (n: number) => [n & 0xff, (n >>> 8) & 0xff];
const le32 = (n: number) => [
  n & 0xff,
  (n >>> 8) & 0xff,
  (n >>> 16) & 0xff,
  (n >>> 24) & 0xff,
];
const le64 = (n: number) => [...le32(n % 0x1_0000_0000), ...le32(Math.floor(n / 0x1_0000_0000))];
const bytes = (arr: number[]) => Uint8Array.from(arr);

/** 确定性伪随机(BAD 夹具用)。 */
function pseudoRandom(length: number, seed = 0x1234567): Uint8Array {
  const out = new Uint8Array(length);
  let x = seed;
  for (let i = 0; i < length; i += 1) {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    out[i] = x & 0xff;
  }
  return out;
}

// ---- EBML ----
const ebmlId = (id: number) => {
  const out: number[] = [];
  for (let v = id; v > 0; v = Math.floor(v / 256)) out.unshift(v & 0xff);
  return out;
};
/** 8 字节长度 vint;null = 未知长度。 */
const ebmlSize = (size: number | null) =>
  size === null
    ? [0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]
    : [0x01, ...be32(Math.floor(size / 0x1_0000_0000)).slice(1), ...be32(size % 0x1_0000_0000)];
const el = (id: number, ...bodies: number[][]) => {
  const body = bodies.flat();
  return [...ebmlId(id), ...ebmlSize(body.length), ...body];
};
const elUnknown = (id: number, ...bodies: number[][]) => [
  ...ebmlId(id),
  ...ebmlSize(null),
  ...bodies.flat(),
];
const uint = (n: number) => be32(n);
const float64 = (n: number) => {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, n);
  return Array.from(new Uint8Array(view.buffer));
};
const opusHead = (preSkip: number) => [
  ...ascii('OpusHead'),
  1,
  1,
  ...le16(preSkip),
  ...le32(48000),
  0,
  0,
  0,
];
/** CELT 20ms 单帧包的 TOC(config 31, code 0)。 */
const TOC_20MS = 31 << 3;
/** SILK 60ms 单帧包的 TOC(config 3, code 0)。 */
const TOC_60MS = 3 << 3;

const simpleBlock = (track: number, relativeMs: number, payload: number[]) =>
  el(0xa3, [0x80 | track, ...be16(relativeMs & 0xffff), 0x80, ...payload]);

/**
 * Chrome MediaRecorder 形状的 webm:EBML 头 + 未知长度 Segment(Info 无 Duration
 * 或按需写 Duration)+ Tracks(Opus)+ 若干未知长度 Cluster。
 */
function webm(opts: {
  blocks: { atMs: number; toc?: number }[];
  clusterEveryMs?: number;
  infoDurationMs?: number;
  unknownSizes?: boolean;
  video?: boolean;
}): Uint8Array {
  const unknown = opts.unknownSizes ?? true;
  const every = opts.clusterEveryMs ?? 5000;
  const clusters: number[][] = [];
  let current: number[] = [];
  let base = -1;
  const flush = () => {
    if (base < 0) return;
    const body = [el(0xe7, uint(base)), current];
    clusters.push(unknown ? elUnknown(0x1f43b675, ...body) : el(0x1f43b675, ...body));
  };
  for (const block of opts.blocks) {
    const clusterBase = Math.floor(block.atMs / every) * every;
    if (clusterBase !== base) {
      flush();
      base = clusterBase;
      current = [];
    }
    current.push(...simpleBlock(1, block.atMs - base, [block.toc ?? TOC_20MS, 0, 0, 0]));
  }
  flush();
  const trackEntry = el(
    0xae,
    el(0xd7, [1]),
    el(0x83, [opts.video ? 1 : 2]),
    el(0x86, ascii(opts.video ? 'V_VP8' : 'A_OPUS')),
    opts.video ? [] : el(0x63a2, opusHead(312))
  );
  const info = el(
    0x1549a966,
    el(0x2ad7b1, uint(1_000_000)),
    opts.infoDurationMs !== undefined ? el(0x4489, float64(opts.infoDurationMs)) : []
  );
  const segmentBody = [info, el(0x1654ae6b, trackEntry), ...clusters];
  return bytes([
    ...el(0x1a45dfa3, el(0x4282, ascii('webm'))),
    ...(unknown ? elUnknown(0x18538067, ...segmentBody) : el(0x18538067, ...segmentBody)),
  ]);
}

const everyMs = (count: number, stepMs: number, toc?: number) =>
  Array.from({ length: count }, (_, i) => ({ atMs: i * stepMs, toc }));

// ---- Ogg ----
function oggPage(opts: {
  serial: number;
  seq: number;
  granule: number | null;
  bos?: boolean;
  packets: number[][];
}): number[] {
  const lacing: number[] = [];
  for (const packet of opts.packets) {
    let n = packet.length;
    while (n >= 255) {
      lacing.push(255);
      n -= 255;
    }
    lacing.push(n);
  }
  return [
    ...ascii('OggS'),
    0,
    opts.bos ? 0x02 : 0,
    ...(opts.granule === null ? new Array(8).fill(0xff) : le64(opts.granule)),
    ...le32(opts.serial),
    ...le32(opts.seq),
    0,
    0,
    0,
    0, // CRC(不校验)
    lacing.length,
    ...lacing,
    ...opts.packets.flat(),
  ];
}

/** Ogg Opus:packets 个包,每个包按 toc 计;granule 可伪造。 */
function oggOpus(opts: {
  packets: number;
  toc: number;
  lastGranule: number;
  preSkip?: number;
  /** 在第几张数据页之后塞垃圾字节。 */
  junkAfterPage?: number;
}) {
  const pages: number[] = [
    ...oggPage({ serial: 7, seq: 0, granule: 0, bos: true, packets: [opusHead(opts.preSkip ?? 312)] }),
    ...oggPage({ serial: 7, seq: 1, granule: 0, packets: [ascii('OpusTags\0\0\0\0\0\0\0\0')] }),
  ];
  let seq = 2;
  for (let left = opts.packets; left > 0; ) {
    const n = Math.min(left, 100);
    left -= n;
    const packets = Array.from({ length: n }, () => [opts.toc, 1, 2]);
    pages.push(...oggPage({ serial: 7, seq: seq++, granule: left === 0 ? opts.lastGranule : 0, packets }));
    if (seq - 2 === opts.junkAfterPage) pages.push(...ascii('JUNK!OggJUNK'));
  }
  return bytes(pages);
}

// ---- FLAC ----
const CRC8 = (data: number[]) => {
  let crc = 0;
  for (const b of data) {
    crc ^= b;
    for (let k = 0; k < 8; k += 1) crc = crc & 0x80 ? ((crc << 1) ^ 0x07) & 0xff : (crc << 1) & 0xff;
  }
  return crc;
};
/** 一帧:4096 样本(块码 12)、44.1kHz(码 9)、立体声 16bit;帧号 < 128。 */
const flacFrame = (n: number, payload = 300) => {
  const header = [0xff, 0xf8, (12 << 4) | 9, (1 << 4) | (4 << 1), n];
  return [...header, CRC8(header), ...new Array(payload).fill(0x11)];
};
function flac(opts: { frames: number; declaredSamples: number; rate?: number }) {
  const rate = opts.rate ?? 44100;
  const streaminfo = [
    ...be16(4096),
    ...be16(4096),
    0,
    0,
    0,
    0,
    0,
    0,
    (rate >> 12) & 0xff,
    (rate >> 4) & 0xff,
    ((rate & 0x0f) << 4) | (1 << 1) | 0, // 2 声道(-1 = 1),bps 高位
    (15 << 4) | 0, // bps 低 4 位(16-1=15)+ 总样本高 4 位
    ...be32(opts.declaredSamples),
    ...new Array(16).fill(0), // MD5
  ];
  const padding = new Array(1000).fill(0);
  return bytes([
    ...ascii('fLaC'),
    0x00,
    0,
    0,
    34,
    ...streaminfo,
    0x81, // last + PADDING
    ...[0, (padding.length >> 8) & 0xff, padding.length & 0xff],
    ...padding,
    ...Array.from({ length: opts.frames }, (_, i) => flacFrame(i)).flat(),
  ]);
}

// ---- ADTS ----
/** 44.1kHz 立体声 ADTS 帧,帧长 `length`,1 个原始块(1024 样本)。 */
const adtsFrame = (length = 100) => {
  const frame = new Array(length).fill(0x22);
  frame.splice(
    0,
    7,
    0xff,
    0xf1,
    (1 << 6) | (4 << 2),
    (2 << 6) | ((length >> 11) & 0x03),
    (length >> 3) & 0xff,
    ((length & 0x07) << 5) | 0x1f,
    0xfc
  );
  return frame;
};

// ---- AVI ----
const riffChunk = (id: string, body: number[]) => [
  ...ascii(id),
  ...le32(body.length),
  ...body,
  ...(body.length & 1 ? [0] : []),
];
const riffList = (kind: 'RIFF' | 'LIST', list: string, ...children: number[][]) => {
  const body = [...ascii(list), ...children.flat()];
  return [...ascii(kind), ...le32(body.length), ...body];
};
function avi(opts: {
  moviFrames: number;
  indexFrames: number;
  avihFrames: number;
  usPerFrame?: number;
  scale?: number;
  rate?: number;
}) {
  const avih = riffChunk('avih', [
    ...le32(opts.usPerFrame ?? 40000),
    ...le32(0),
    ...le32(0),
    ...le32(0),
    ...le32(opts.avihFrames),
    ...new Array(36).fill(0),
  ]);
  const strh = riffChunk('strh', [
    ...ascii('vids'),
    ...ascii('MJPG'),
    ...le32(0),
    ...le32(0),
    ...le32(0),
    ...le32(opts.scale ?? 1),
    ...le32(opts.rate ?? 25),
    ...le32(0),
    ...le32(opts.avihFrames),
    ...new Array(20).fill(0),
  ]);
  const hdrl = riffList('LIST', 'hdrl', avih, riffList('LIST', 'strl', strh));
  const frames = Array.from({ length: opts.moviFrames }, () => riffChunk('00dc', new Array(21).fill(0x33)));
  const movi = riffList('LIST', 'movi', ...frames);
  const idx1 = riffChunk(
    'idx1',
    Array.from({ length: opts.indexFrames }, (_, i) => [...ascii('00dc'), ...le32(0x10), ...le32(4 + i * 30), ...le32(21)]).flat()
  );
  return bytes(riffList('RIFF', 'AVI ', hdrl, movi, idx1));
}

// ---- 分片 MP4 ----
const atom = (type: string, ...bodies: number[][]): number[] => {
  const body = bodies.flat();
  return [...be32(8 + body.length), ...ascii(type), ...body];
};
const fullBox = (version = 0, flags = 0) => [version, (flags >> 16) & 0xff, (flags >> 8) & 0xff, flags & 0xff];

function fragmentedMp4(opts: {
  fragments: { samples: number; perSample?: number; tfhdDefault?: number }[];
  trexDefault?: number;
  mehd?: number;
  mdatBytes?: number;
  timescale?: number;
}) {
  const timescale = opts.timescale ?? 1000;
  const tkhd = atom('tkhd', fullBox(), be32(0), be32(0), be32(1), be32(0), be32(0), new Array(60).fill(0));
  const mdhd = atom('mdhd', fullBox(), be32(0), be32(0), be32(timescale), be32(0), [0, 0, 0, 0]);
  const stbl = atom('stbl', atom('stts', fullBox(), be32(0)), atom('stsz', fullBox(), be32(0), be32(0)));
  const trak = atom('trak', tkhd, atom('mdia', mdhd, atom('minf', stbl)));
  const mvhd = atom('mvhd', fullBox(), be32(0), be32(0), be32(1000), be32(0), new Array(80).fill(0));
  const mvex = atom(
    'mvex',
    opts.mehd !== undefined ? atom('mehd', fullBox(), be32(opts.mehd)) : [],
    atom('trex', fullBox(), be32(1), be32(1), be32(opts.trexDefault ?? 0), be32(0), be32(0))
  );
  const parts: number[][] = [
    atom('ftyp', ascii('iso5'), be32(512), ascii('iso5'), ascii('dash')),
    atom('moov', mvhd, trak, mvex),
  ];
  opts.fragments.forEach((fragment, i) => {
    const tfhdFlags = fragment.tfhdDefault !== undefined ? 0x08 : 0;
    const tfhd = atom(
      'tfhd',
      fullBox(0, tfhdFlags | 0x020000),
      be32(1),
      fragment.tfhdDefault !== undefined ? be32(fragment.tfhdDefault) : []
    );
    const trunFlags = 0x01 | (fragment.perSample !== undefined ? 0x100 | 0x200 : 0x200);
    const entries = Array.from({ length: fragment.samples }, () => [
      ...(fragment.perSample !== undefined ? be32(fragment.perSample) : []),
      ...be32(10),
    ]).flat();
    const trun = atom('trun', fullBox(0, trunFlags), be32(fragment.samples), be32(0), entries);
    parts.push(
      atom('moof', atom('mfhd', fullBox(), be32(i + 1)), atom('traf', tfhd, trun)),
      atom('mdat', new Array(opts.mdatBytes ?? 32).fill(0))
    );
  });
  return bytes(parts.flat());
}

// ---------------------------------------------------------------- 假 fetch
interface FakeOpts {
  /** 响应体切成这么大的碎块(流式)。 */
  chunkSize?: number;
  /** 从第几次请求起挂住(1 起算)。 */
  hangFrom?: number;
  ignoreRange?: boolean;
}
function fakeFetch(file: Uint8Array, opts: FakeOpts = {}) {
  const calls: { url: string; range: string | null }[] = [];
  const body = (data: Uint8Array) => {
    if (!opts.chunkSize) return data.slice();
    const size = opts.chunkSize;
    let at = 0;
    return new ReadableStream<Uint8Array>({
      pull(controller) {
        if (at >= data.length) {
          controller.close();
          return;
        }
        controller.enqueue(data.slice(at, at + size));
        at += size;
      },
    });
  };
  const impl = (async (input: string | URL | Request, init?: RequestInit) => {
    const range = new Headers(init?.headers).get('range');
    calls.push({ url: String(input), range });
    if (opts.hangFrom !== undefined && calls.length >= opts.hangFrom) {
      return new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      });
    }
    const match = range ? /bytes=(\d+)-(\d+)/.exec(range) : null;
    if (!match || opts.ignoreRange) {
      return new Response(body(file), {
        status: 200,
        headers: { 'content-length': String(file.length) },
      });
    }
    const start = Number(match[1]);
    const end = Math.min(Number(match[2]), file.length - 1);
    if (start >= file.length) {
      return new Response(null, { status: 416, headers: { 'content-range': `bytes */${file.length}` } });
    }
    return new Response(body(file.slice(start, end + 1)), {
      status: 206,
      headers: { 'content-range': `bytes ${start}-${end}/${file.length}` },
    });
  }) as typeof fetch;
  return { impl, calls };
}

async function probe(
  file: Uint8Array,
  name: string,
  fake: FakeOpts = {},
  extra: Partial<MediaDurationProbeOptions> = {}
) {
  const f = fakeFetch(file, fake);
  const result = await probeMediaDuration(`${MEDIA}/uploads/${name}`, {
    mediaBaseUrl: MEDIA,
    fetchImpl: f.impl,
    ...extra,
  });
  return { result, calls: f.calls };
}

/** 整块回与碎块回(7 字节一块)结果一致。 */
async function probeBothWays(file: Uint8Array, name: string) {
  const whole = await probe(file, name);
  const chunked = await probe(file, name, { chunkSize: 7 });
  expect(chunked.result).toEqual(whole.result);
  return whole.result;
}

// ---------------------------------------------------------------- 用例
describe('EBML(webm / weba)', () => {
  it('伪造 Info.Duration(写 1 秒)、块走到 300 秒:量出 300 秒', async () => {
    const file = webm({ blocks: everyMs(301, 1000), infoDurationMs: 1000, unknownSizes: false });
    expect(ebmlDurationSeconds(file)).toBeCloseTo(300, 0);
    const result = await probeBothWays(file, 'v.webm');
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.format).toBe('webm');
      expect(result.seconds).toBeGreaterThanOrEqual(300);
    }
  });

  it('Chrome MediaRecorder 形状(未知长度 Segment / Cluster,无 Duration):6 秒量出 6 秒', async () => {
    const file = webm({ blocks: everyMs(300, 20) });
    const seconds = ebmlDurationSeconds(file);
    expect(seconds).not.toBeNull();
    expect(seconds!).toBeGreaterThan(5.9);
    expect(seconds!).toBeLessThan(6.1);
    const result = await probeBothWays(file, 'voiceover.weba');
    expect(result).toMatchObject({ ok: true, format: 'webm' });
  });

  it('Opus 块时间码全写 0:按逐包 TOC 数样本(1000 × 60ms ≈ 60 秒)', () => {
    const file = webm({ blocks: Array.from({ length: 1000 }, () => ({ atMs: 0, toc: TOC_60MS })) });
    expect(ebmlDurationSeconds(file)).toBeCloseTo(60 - 312 / 48000, 2);
  });

  it('Xiph lacing 的 Opus 块:逐帧拆开数 TOC(10 块 × 5 帧 × 60ms ≈ 3 秒)', () => {
    const laced = [0x81, 0, 0, 0x80 | 0x02, 4, 3, 3, 3, 3, ...Array.from({ length: 5 }, () => [TOC_60MS, 0, 0]).flat()];
    const base = Array.from(webm({ blocks: [] }));
    const cluster = elUnknown(0x1f43b675, el(0xe7, uint(0)), ...Array.from({ length: 10 }, () => el(0xa3, laced)));
    expect(ebmlDurationSeconds(bytes([...base, ...cluster]))).toBeCloseTo(3 - 312 / 48000, 3);
  });

  it('视频轨(非 Opus)按时间码走', () => {
    const file = webm({ blocks: everyMs(121, 100), video: true, infoDurationMs: 500 });
    expect(ebmlDurationSeconds(file)).toBeCloseTo(12, 1);
  });

  it('EBML 头后面全是垃圾:量不出(parse_failed)', async () => {
    const file = bytes([0x1a, 0x45, 0xdf, 0xa3, ...Array.from(pseudoRandom(4000))]);
    const { result } = await probe(file, 'bad.webm');
    expect(result).toMatchObject({ ok: false, reason: 'parse_failed', format: 'webm' });
  });

  it('超过视频封顶 → too_large', async () => {
    const file = webm({ blocks: everyMs(300, 20) });
    const { result } = await probe(file, 'v.webm', {}, { maxVideoBytes: 1000 });
    expect(result).toMatchObject({ ok: false, reason: 'too_large' });
  });
});

describe('Ogg', () => {
  it('Opus granule 伪造(写 1 秒):按逐包 TOC 求和(1000 × 60ms ≈ 60 秒)', async () => {
    const file = oggOpus({ packets: 1000, toc: TOC_60MS, lastGranule: 48000 + 312 });
    expect(oggDurationSeconds(file)).toBeCloseTo(60 - 312 / 48000, 2);
    const result = await probeBothWays(file, 'a.ogg');
    expect(result).toMatchObject({ ok: true, format: 'ogg' });
  });

  it('诚实 Opus:granule 与包数一致,量出 6 秒', () => {
    const file = oggOpus({ packets: 300, toc: TOC_20MS, lastGranule: 300 * 960 + 312 });
    expect(oggDurationSeconds(file)).toBeCloseTo(6, 2);
  });

  it('Vorbis:最大 granule ÷ 采样率', () => {
    const idHeader = [0x01, ...ascii('vorbis'), ...le32(0), 2, ...le32(44100), ...new Array(16).fill(0)];
    const file = bytes([
      ...oggPage({ serial: 3, seq: 0, granule: 0, bos: true, packets: [idHeader] }),
      ...oggPage({ serial: 3, seq: 1, granule: 44100 * 3, packets: [[1, 2, 3]] }),
      ...oggPage({ serial: 3, seq: 2, granule: 44100 * 42, packets: [[4, 5, 6]] }),
    ]);
    expect(oggDurationSeconds(file)).toBeCloseTo(42, 3);
  });

  it('页间夹垃圾:重找捕获码继续走', () => {
    const file = oggOpus({ packets: 300, toc: TOC_20MS, lastGranule: 312, junkAfterPage: 1 });
    expect(oggDurationSeconds(file)).toBeCloseTo(6 - 312 / 48000, 4);
  });

  it('超过音频封顶 → too_large', async () => {
    const file = oggOpus({ packets: 1000, toc: TOC_60MS, lastGranule: 0 });
    const { result } = await probe(file, 'a.ogg', {}, { maxAudioBytes: 2000 });
    expect(result).toMatchObject({ ok: false, reason: 'too_large' });
  });
});

describe('FLAC', () => {
  it('STREAMINFO 总样本数伪造(写 1 秒):逐帧(CRC-8 校验)累加 100 × 4096 样本', async () => {
    const file = flac({ frames: 100, declaredSamples: 44100 });
    expect(flacDurationSeconds(file)).toBeCloseTo((100 * 4096) / 44100, 3);
    const result = await probeBothWays(file, 'a.flac');
    expect(result).toMatchObject({ ok: true, format: 'flac' });
  });

  it('帧头 CRC-8 不对的假同步码不计', () => {
    const file = Array.from(flac({ frames: 10, declaredSamples: 0 }));
    // 在最后一帧后面塞一个 CRC 错的「帧头」。
    file.push(0xff, 0xf8, (12 << 4) | 9, (1 << 4) | (4 << 1), 11, 0x00, ...new Array(20).fill(0x11));
    expect(flacDurationSeconds(bytes(file))).toBeCloseTo((10 * 4096) / 44100, 3);
  });

  it('STREAMINFO 自报更长时取大(诚实文件不因取大而缩短)', () => {
    expect(flacDurationSeconds(flac({ frames: 10, declaredSamples: 44100 * 5 }))).toBeCloseTo(5, 3);
  });

  it('ID3v2 前缀的 FLAC 也认得', async () => {
    const tag = [...ascii('ID3'), 4, 0, 0, 0, 0, 0, 20, ...new Array(20).fill(0)];
    const file = bytes([...tag, ...flac({ frames: 20, declaredSamples: 0 })]);
    const { result } = await probe(file, 'a.flac');
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.format).toBe('flac');
      expect(result.seconds).toBeCloseTo((20 * 4096) / 44100, 3);
    }
  });
});

describe('AAC(ADTS)', () => {
  it('逐帧走 1024 样本 / 帧;帧间垃圾重同步后继续累计', async () => {
    const frames = Array.from({ length: 431 }, () => adtsFrame());
    const file = bytes([
      ...frames.slice(0, 200).flat(),
      ...ascii('JUNKJUNK'),
      ...frames.slice(200).flat(),
    ]);
    expect(adtsFrameWalkSeconds(file)).toBeCloseTo((431 * 1024) / 44100, 3);
    const result = await probeBothWays(file, 'a.aac');
    expect(result).toMatchObject({ ok: true, format: 'aac' });
  });
});

describe('AVI', () => {
  it('avih 伪造(写 25 帧 = 1 秒):按 movi 视频块数 × dwScale ÷ dwRate(250 帧 = 10 秒)', async () => {
    const file = avi({ moviFrames: 250, indexFrames: 250, avihFrames: 25 });
    expect(aviDurationSeconds(file)).toBeCloseTo(10, 3);
    const result = await probeBothWays(file, 'v.avi');
    expect(result).toEqual({ ok: true, format: 'avi', seconds: 10 });
  });

  it('idx1 登记得比 movi 多:取大', () => {
    expect(aviDurationSeconds(avi({ moviFrames: 50, indexFrames: 300, avihFrames: 25 }))).toBeCloseTo(12, 3);
  });

  it('avih 自报更长时取大', () => {
    expect(aviDurationSeconds(avi({ moviFrames: 50, indexFrames: 0, avihFrames: 500 }))).toBeCloseTo(20, 3);
  });
});

describe('分片 MP4', () => {
  it('trun 逐样本时长求和(mehd 伪造 1 秒):3 × 10 × 1000 tick = 30 秒', async () => {
    const file = fragmentedMp4({
      fragments: [0, 1, 2].map(() => ({ samples: 10, perSample: 1000 })),
      mehd: 1000,
    });
    expect(fragmentedMp4DurationSeconds(file)).toBe(30);
    const result = await probeBothWays(file, 'rec.mp4');
    expect(result).toEqual({ ok: true, seconds: 30, format: 'mp4' });
  });

  it('trun 不带时长:退到 tfhd 缺省值,再退到 trex 缺省值', () => {
    const tfhd = fragmentedMp4({
      fragments: Array.from({ length: 5 }, () => ({ samples: 4, tfhdDefault: 500 })),
      trexDefault: 1,
    });
    expect(fragmentedMp4DurationSeconds(tfhd)).toBe(10);
    const trex = fragmentedMp4({
      fragments: Array.from({ length: 6 }, () => ({ samples: 30 })),
      trexDefault: 40,
    });
    expect(fragmentedMp4DurationSeconds(trex)).toBeCloseTo(7.2, 6);
  });

  it('mehd 自报更长时取大', () => {
    const file = fragmentedMp4({ fragments: [{ samples: 2, perSample: 1000 }], mehd: 9000 });
    expect(fragmentedMp4DurationSeconds(file)).toBe(9);
  });

  it('大段 mdat 用 Range 跳过,不整段下载', async () => {
    const file = fragmentedMp4({
      fragments: [0, 1, 2, 3].map(() => ({ samples: 6, perSample: 1000 })),
      mdatBytes: 400 * 1024,
    });
    const { result, calls } = await probe(file, 'rec.mp4', { chunkSize: 64 * 1024 });
    expect(result).toEqual({ ok: true, seconds: 24, format: 'mp4' });
    // 头部一次 + 每个 mdat 之后跳一次重连;每次都带 Range。
    expect(calls.length).toBeGreaterThan(2);
    expect(calls.every((c) => c.range !== null)).toBe(true);
    const starts = calls.map((c) => Number(/bytes=(\d+)-/.exec(c.range!)![1]));
    expect(starts.some((s) => s > 400 * 1024)).toBe(true);
  });

  it('服务端不认 Range:顺着读也量得出', async () => {
    const file = fragmentedMp4({
      fragments: [0, 1].map(() => ({ samples: 5, perSample: 1000 })),
      mdatBytes: 300 * 1024,
    });
    const { result } = await probe(file, 'rec.mp4', { ignoreRange: true, chunkSize: 4096 });
    expect(result).toEqual({ ok: true, seconds: 10, format: 'mp4' });
  });

  it('超过视频封顶 → too_large', async () => {
    const file = fragmentedMp4({ fragments: [{ samples: 5, perSample: 1000 }], mdatBytes: 5000 });
    const { result } = await probe(file, 'rec.mp4', {}, { maxVideoBytes: 2000 });
    expect(result).toMatchObject({ ok: false, reason: 'too_large' });
  });
});

describe('量不出 / 超时', () => {
  it('BAD:16KB 随机字节(bad.webm)→ unsupported_format', async () => {
    const { result } = await probe(pseudoRandom(16 * 1024), 'bad.webm');
    expect(result).toEqual({ ok: false, reason: 'unsupported_format' });
  });

  it('流式读到一半挂住:按超时收口,不拖过预算', async () => {
    // 文件比头部缓冲大,第二次请求(流式续读)挂住。
    const file = webm({ blocks: everyMs(5000, 20) });
    expect(file.length).toBeGreaterThan(64 * 1024);
    const started = Date.now();
    const { result } = await probe(file, 'v.webm', { hangFrom: 2 }, { requestTimeoutMs: 50, totalBudgetMs: 200 });
    expect(result).toMatchObject({ ok: false, reason: 'timeout', format: 'webm' });
    expect(Date.now() - started).toBeLessThan(2000);
  });
});
