/**
 * 服务端输入媒体时长探针(LQW-143,src/shared/lib/media-duration-probe.ts)。
 *
 * 钉死的几件事:
 *   1. 不信自报数:伪造 mvhd 的 MP4、伪造 Xing 的 MP3、data 块长虚报的 WAV,
 *      量出来的都是解码器实际会走的长度;
 *   2. 带 edit list 裁剪的 MP4 按裁剪后算(应放行的诚实文件);
 *   3. 只看 moov 时,带 mvex 的分片 MP4 回 fragmented_mp4(由探针改走分片走读,
 *      见 media-duration-probe-formats.test.ts);坏文件回 ok:false,不猜;
 *   4. 抓取纪律:外站 / 非 https 零抓取;不跟随跨主机重定向;超时有界;
 *      服务端不认 Range 时也按封顶读。
 */
import { describe, expect, it } from 'vitest';

import {
  checkMediaUrl,
  mp3FrameWalkSeconds,
  parseIsoBmffDuration,
  probeMediaDuration,
  wavSecondsFrom,
} from '@/shared/lib/media-duration-probe';

const MEDIA = 'https://media.example.com';
const URL_ON_MEDIA = `${MEDIA}/uploads/x/clip.mp4`;

// ---------------------------------------------------------------- 字节构造
const ascii = (s: string) => Array.from(s, (c) => c.charCodeAt(0));
const be32 = (n: number) => [
  (n >>> 24) & 0xff,
  (n >>> 16) & 0xff,
  (n >>> 8) & 0xff,
  n & 0xff,
];
const le32 = (n: number) => [
  n & 0xff,
  (n >>> 8) & 0xff,
  (n >>> 16) & 0xff,
  (n >>> 24) & 0xff,
];
const le16 = (n: number) => [n & 0xff, (n >>> 8) & 0xff];
const atom = (type: string, ...bodies: number[][]): number[] => {
  const body = bodies.flat();
  return [...be32(8 + body.length), ...ascii(type), ...body];
};
const fullBox = (version = 0) => [version, 0, 0, 0];

const ftyp = atom('ftyp', ascii('isom'), be32(512), ascii('isom'), ascii('mp42'));
const mvhd = (timescale: number, duration: number) =>
  atom('mvhd', fullBox(), be32(0), be32(0), be32(timescale), be32(duration), new Array(80).fill(0));
const mdhd = (timescale: number, duration: number) =>
  atom('mdhd', fullBox(), be32(0), be32(0), be32(timescale), be32(duration), [0, 0, 0, 0]);
const stts = (entries: [number, number][]) =>
  atom('stts', fullBox(), be32(entries.length), ...entries.map(([n, d]) => [...be32(n), ...be32(d)]));
const stsz = (count: number) => atom('stsz', fullBox(), be32(0), be32(count));
const elst = (segments: number[]) =>
  atom('elst', fullBox(), be32(segments.length), ...segments.map((d) => [...be32(d), ...be32(0), 0, 1, 0, 0]));

function trak(opts: {
  timescale: number;
  mdhdDuration: number;
  stts?: [number, number][];
  stszCount?: number;
  edits?: number[];
}) {
  const stbl = atom(
    'stbl',
    opts.stts ? stts(opts.stts) : [],
    opts.stszCount !== undefined ? stsz(opts.stszCount) : []
  );
  return atom(
    'trak',
    opts.edits ? atom('edts', elst(opts.edits)) : [],
    atom('mdia', mdhd(opts.timescale, opts.mdhdDuration), atom('minf', stbl))
  );
}

/** 一条 44.1kHz 音轨:samples 帧 × 1024。 */
const audioTrak = (seconds: number, extra: Partial<Parameters<typeof trak>[0]> = {}) => {
  const frames = Math.round((seconds * 44100) / 1024);
  return trak({
    timescale: 44100,
    mdhdDuration: frames * 1024,
    stts: [[frames, 1024]],
    stszCount: frames,
    ...extra,
  });
};

const mp4 = (moovChildren: number[][], opts: { moovLast?: boolean } = {}) => {
  const moov = atom('moov', ...moovChildren);
  const mdat = atom('mdat', new Array(64).fill(0));
  return opts.moovLast ? [...ftyp, ...mdat, ...moov] : [...ftyp, ...moov, ...mdat];
};

/** moov 体(去掉 8 字节 atom 头),给纯解析函数用。 */
const moovBody = (children: number[][]) =>
  Uint8Array.from(atom('moov', ...children).slice(8));

/** MPEG1 Layer III 128kbps 44.1kHz 帧(417 字节,1152 样本)。 */
const MP3_FRAME_SECONDS = 1152 / 44100;
const mp3Frame = (payload: number[] = []) => {
  const frame = new Array(417).fill(0);
  frame.splice(0, 4, 0xff, 0xfb, 0x90, 0x00);
  frame.splice(36, payload.length, ...payload);
  return frame;
};
const id3 = (size: number) => [
  ...ascii('ID3'),
  4,
  0,
  0,
  (size >> 21) & 0x7f,
  (size >> 14) & 0x7f,
  (size >> 7) & 0x7f,
  size & 0x7f,
  ...new Array(size).fill(0),
];

const wav = (opts: {
  sampleRate: number;
  byteRate: number;
  blockAlign: number;
  declaredData: number;
  actualData: number;
}) => [
  ...ascii('RIFF'),
  ...le32(36 + opts.actualData),
  ...ascii('WAVE'),
  ...ascii('fmt '),
  ...le32(16),
  ...le16(1),
  ...le16(1),
  ...le32(opts.sampleRate),
  ...le32(opts.byteRate),
  ...le16(opts.blockAlign),
  ...le16(8),
  ...ascii('data'),
  ...le32(opts.declaredData),
  ...new Array(opts.actualData).fill(0x80),
];

// ---------------------------------------------------------------- 假 fetch
interface FakeOpts {
  ignoreRange?: boolean;
  redirectTo?: string;
  hang?: boolean;
  status?: number;
}
function fakeFetch(file: number[] | Uint8Array, opts: FakeOpts = {}) {
  const bytes = file instanceof Uint8Array ? file : Uint8Array.from(file);
  const calls: string[] = [];
  const impl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push(url);
    if (opts.hang) {
      return new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(new DOMException('aborted', 'AbortError'))
        );
      });
    }
    if (opts.redirectTo) {
      return new Response(null, {
        status: 302,
        headers: { location: opts.redirectTo },
      });
    }
    if (opts.status) return new Response('nope', { status: opts.status });
    const range = new Headers(init?.headers).get('range');
    const match = range ? /bytes=(\d+)-(\d+)/.exec(range) : null;
    if (!match || opts.ignoreRange) {
      return new Response(bytes.slice(), {
        status: 200,
        headers: { 'content-length': String(bytes.length) },
      });
    }
    const start = Number(match[1]);
    const end = Math.min(Number(match[2]), bytes.length - 1);
    if (start >= bytes.length) {
      return new Response(null, {
        status: 416,
        headers: { 'content-range': `bytes */${bytes.length}` },
      });
    }
    return new Response(bytes.slice(start, end + 1), {
      status: 206,
      headers: { 'content-range': `bytes ${start}-${end}/${bytes.length}` },
    });
  }) as typeof fetch;
  return { impl, calls };
}

const probe = (file: number[] | Uint8Array, url = URL_ON_MEDIA, opts: FakeOpts = {}) => {
  const fake = fakeFetch(file, opts);
  return probeMediaDuration(url, { mediaBaseUrl: MEDIA, fetchImpl: fake.impl }).then(
    (result) => ({ result, calls: fake.calls })
  );
};

// ---------------------------------------------------------------- 用例
describe('checkMediaUrl', () => {
  it('只认 https + 我们的媒体域', () => {
    expect(checkMediaUrl(`${MEDIA}/a.mp3`, MEDIA).ok).toBe(true);
    expect(checkMediaUrl('http://media.example.com/a.mp3', MEDIA)).toMatchObject({ reason: 'not_https' });
    expect(checkMediaUrl('https://example.com/a.mp3', MEDIA)).toMatchObject({ reason: 'foreign_host' });
    expect(checkMediaUrl('https://media.example.com.evil.com/a.mp3', MEDIA)).toMatchObject({ reason: 'foreign_host' });
    expect(checkMediaUrl('https://media.example.com:8443/a.mp3', MEDIA)).toMatchObject({ reason: 'foreign_host' });
    expect(checkMediaUrl('https://u:p@media.example.com/a.mp3', MEDIA)).toMatchObject({ reason: 'foreign_host' });
    expect(checkMediaUrl('not a url', MEDIA)).toMatchObject({ reason: 'invalid_url' });
    expect(checkMediaUrl(`${MEDIA}/a.mp3`, '')).toMatchObject({ reason: 'foreign_host' });
  });
});

describe('ISO BMFF', () => {
  it('伪造 mvhd(写 1 秒)不影响:按轨道样本表量出 300 秒', () => {
    const result = parseIsoBmffDuration(moovBody([mvhd(1000, 1000), audioTrak(300, { mdhdDuration: 44100 })]));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.seconds).toBeCloseTo(300, 0);
  });

  it('stsz 样本数多于 stts 覆盖:按末条 delta 外推', () => {
    const result = parseIsoBmffDuration(
      moovBody([mvhd(1000, 1000), trak({ timescale: 1000, mdhdDuration: 1000, stts: [[1, 1000]], stszCount: 30 })])
    );
    expect(result).toEqual({ ok: true, seconds: 30 });
  });

  it('带 edit list 裁剪的诚实 MP4:按 edit list 算(应放行)', () => {
    // 媒体 10 秒,edit list 只播前 4 秒。
    const result = parseIsoBmffDuration(moovBody([mvhd(1000, 4000), audioTrak(10, { edits: [4000] })]));
    expect(result).toEqual({ ok: true, seconds: 4 });
  });

  it('多轨取最长', () => {
    const result = parseIsoBmffDuration(
      moovBody([
        mvhd(600, 600),
        trak({ timescale: 600, mdhdDuration: 600, stts: [[2, 300]], stszCount: 2 }),
        audioTrak(7),
      ])
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.seconds).toBeCloseTo(7, 1);
  });

  it('分片 MP4(mvex,样本表为空)量不出', () => {
    const result = parseIsoBmffDuration(
      moovBody([mvhd(1000, 0), trak({ timescale: 1000, mdhdDuration: 0, stts: [], stszCount: 0 }), atom('mvex', atom('trex', new Array(24).fill(0)))])
    );
    expect(result).toEqual({ ok: false, reason: 'fragmented_mp4' });
  });

  it('经 Range 跳到文件尾的 moov(非 faststart)', async () => {
    const { result, calls } = await probe(mp4([mvhd(1000, 1000), audioTrak(12)], { moovLast: true }));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.format).toBe('mp4');
      expect(result.seconds).toBeCloseTo(12, 1);
    }
    expect(calls.every((u) => u === URL_ON_MEDIA)).toBe(true);
  });

  it('服务端不认 Range(200 整文件)也能量', async () => {
    const { result } = await probe(mp4([mvhd(1000, 1000), audioTrak(5)]), URL_ON_MEDIA, { ignoreRange: true });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.seconds).toBeCloseTo(5, 1);
  });

  it('moov 超封顶 → too_large', async () => {
    const file = mp4([mvhd(1000, 1000), audioTrak(5)]);
    const fake = fakeFetch(file);
    const result = await probeMediaDuration(URL_ON_MEDIA, {
      mediaBaseUrl: MEDIA,
      fetchImpl: fake.impl,
      maxMoovBytes: 16,
    });
    expect(result).toMatchObject({ ok: false, reason: 'too_large' });
  });
});

describe('MP3', () => {
  it('伪造 Xing(自报 1 帧)不影响:逐帧走出 30 秒', async () => {
    const frames = Math.round(30 / MP3_FRAME_SECONDS);
    const xing = mp3Frame([...ascii('Xing'), 0, 0, 0, 1, ...be32(1)]);
    const file = [...id3(200), ...xing, ...Array.from({ length: frames }, () => mp3Frame()).flat()];
    expect(mp3FrameWalkSeconds(Uint8Array.from(file))).toBeCloseTo((frames + 1) * MP3_FRAME_SECONDS, 3);
    const { result } = await probe(file, `${MEDIA}/a.mp3`);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.format).toBe('mp3');
      expect(result.seconds).toBeGreaterThan(29.9);
    }
  });

  it('帧间夹垃圾字节:重同步后继续累计', () => {
    const frames = Array.from({ length: 40 }, () => mp3Frame());
    const file = [...frames.slice(0, 20).flat(), ...ascii('JUNKJUNKJUNK'), ...frames.slice(20).flat(), ...ascii('TAG'), ...new Array(125).fill(0x20)];
    expect(mp3FrameWalkSeconds(Uint8Array.from(file))).toBeCloseTo(40 * MP3_FRAME_SECONDS, 3);
  });

  it('不是 MP3 的缓冲回 null', () => {
    expect(mp3FrameWalkSeconds(Uint8Array.from(new Array(1000).fill(0)))).toBeNull();
  });

  it('超过音频封顶 → too_large', async () => {
    const file = Array.from({ length: 100 }, () => mp3Frame()).flat();
    const fake = fakeFetch(file);
    const result = await probeMediaDuration(`${MEDIA}/a.mp3`, {
      mediaBaseUrl: MEDIA,
      fetchImpl: fake.impl,
      maxAudioBytes: 1000,
    });
    expect(result).toMatchObject({ ok: false, reason: 'too_large' });
  });
});

describe('WAV', () => {
  it('data 块长虚报:与文件实际剩余字节取小', async () => {
    const file = wav({ sampleRate: 8000, byteRate: 8000, blockAlign: 1, declaredData: 8000 * 60, actualData: 8000 * 2 });
    const { result } = await probe(file, `${MEDIA}/a.wav`);
    expect(result).toEqual({ ok: true, seconds: 2, format: 'wav' });
  });

  it('byteRate 虚报偏大:PCM 按 sampleRate × blockAlign 取小', async () => {
    const file = wav({ sampleRate: 8000, byteRate: 8000 * 50, blockAlign: 1, declaredData: 8000 * 3, actualData: 8000 * 3 });
    const { result } = await probe(file, `${MEDIA}/a.wav`);
    expect(result).toEqual({ ok: true, seconds: 3, format: 'wav' });
  });

  it('纯函数:流式写出(0xFFFFFFFF)按剩余字节', () => {
    const fmt = Uint8Array.from([...le16(1), ...le16(1), ...le32(8000), ...le32(8000), ...le16(1), ...le16(8)]);
    expect(wavSecondsFrom({ fmt, dataStart: 44, declaredDataBytes: 0xffffffff, totalBytes: 44 + 16000 })).toBe(2);
    expect(wavSecondsFrom({ fmt, dataStart: 44, declaredDataBytes: 0xffffffff, totalBytes: null })).toBeNull();
  });
});

describe('量不出 / 抓取纪律', () => {
  it('只有 EBML 魔数、没有 Segment 的 webm 量不出(parse_failed;LQW-144 起 webm 可解析)', async () => {
    const { result } = await probe([0x1a, 0x45, 0xdf, 0xa3, ...new Array(60).fill(0)], `${MEDIA}/v.webm`);
    expect(result).toEqual({ ok: false, reason: 'parse_failed', format: 'webm' });
  });

  it('外站 / 非 https:零抓取', async () => {
    for (const url of ['https://example.com/a.mp3', 'http://media.example.com/a.mp3']) {
      const { result, calls } = await probe([1, 2, 3], url);
      expect(result).toEqual({ ok: false, reason: 'url_not_allowed' });
      expect(calls).toEqual([]);
    }
  });

  it('跨主机重定向不跟随', async () => {
    const { result, calls } = await probe([], `${MEDIA}/a.mp3`, { redirectTo: 'https://evil.example/a.mp3' });
    expect(result).toEqual({ ok: false, reason: 'redirect_blocked' });
    expect(calls).toEqual([`${MEDIA}/a.mp3`]);
  });

  it('404 → fetch_failed', async () => {
    const { result } = await probe([], `${MEDIA}/a.mp3`, { status: 404 });
    expect(result).toEqual({ ok: false, reason: 'fetch_failed' });
  });

  it('请求挂住:按超时收口,不拖过预算', async () => {
    const fake = fakeFetch([], { hang: true });
    const started = Date.now();
    const result = await probeMediaDuration(`${MEDIA}/a.mp3`, {
      mediaBaseUrl: MEDIA,
      fetchImpl: fake.impl,
      requestTimeoutMs: 50,
      totalBudgetMs: 100,
    });
    expect(result).toEqual({ ok: false, reason: 'timeout' });
    expect(Date.now() - started).toBeLessThan(2000);
  });
});
