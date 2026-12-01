/**
 * 视频秒数 / 宽高的字节嗅探(`sniffVideoMeta`):按秒计价面在后台标签页里 `<video>`
 * 探不出秒数时的兜底(2026-09-10,Edit Video 验收实测 6 s 片按 30 s 上限报 5850)。
 * 用合成的最小 MP4 走 Range 假 fetch:moov 在文件尾(非 faststart)要按 atom 头跳过去、
 * mvhd v0 / v1 两种布局、tkhd 的 16.16 宽高、服务端不认 Range(回 200 整文件)、
 * 非 MP4 容器与 moov 超封顶一律 null。
 */
import { describe, expect, it, vi } from 'vitest';

import { parseMoov, sniffVideoMeta } from '@/shared/lib/video-duration';

const ascii = (s: string) => Array.from(s, (c) => c.charCodeAt(0));
const be32 = (n: number) => [
  (n >>> 24) & 0xff,
  (n >>> 16) & 0xff,
  (n >>> 8) & 0xff,
  n & 0xff,
];
const be64 = (n: number) => [
  ...be32(Math.floor(n / 0x1_0000_0000)),
  ...be32(n >>> 0),
];
const atom = (type: string, body: number[]): number[] => [
  ...be32(8 + body.length),
  ...ascii(type),
  ...body,
];

/** mvhd v0:version/flags(4) + creation(4) + modification(4) + timescale(4) + duration(4) + 其余 80 字节。 */
const mvhdV0 = (timescale: number, duration: number) =>
  atom('mvhd', [
    0,
    0,
    0,
    0,
    ...be32(0),
    ...be32(0),
    ...be32(timescale),
    ...be32(duration),
    ...new Array(80).fill(0),
  ]);
/** mvhd v1:version/flags(4) + creation(8) + modification(8) + timescale(4) + duration(8) + 其余 80 字节。 */
const mvhdV1 = (timescale: number, duration: number) =>
  atom('mvhd', [
    1,
    0,
    0,
    0,
    ...be64(0),
    ...be64(0),
    ...be32(timescale),
    ...be64(duration),
    ...new Array(80).fill(0),
  ]);
/** tkhd v0:宽在 +76、高在 +80(16.16 定点)。 */
const tkhdV0 = (width: number, height: number) => {
  const body = new Array(84).fill(0);
  body.splice(76, 4, ...be32(width * 65536));
  body.splice(80, 4, ...be32(height * 65536));
  return atom('tkhd', body);
};
const tkhdV1 = (width: number, height: number) => {
  const body = new Array(96).fill(0);
  body[0] = 1;
  body.splice(88, 4, ...be32(width * 65536));
  body.splice(92, 4, ...be32(height * 65536));
  return atom('tkhd', body);
};
const ftyp = atom('ftyp', [
  ...ascii('isom'),
  ...be32(512),
  ...ascii('isom'),
  ...ascii('mp42'),
]);

/** Range 假 fetch:按 `bytes=a-b` 切;`ignoreRange` 模拟不认 Range 的服务端(200 整文件)。 */
const fetchFor = (file: number[], opts: { ignoreRange?: boolean } = {}) => {
  const bytes = Uint8Array.from(file);
  const calls: string[] = [];
  const impl = (async (_url: string, init?: RequestInit) => {
    const range = String(
      (init?.headers as Record<string, string>)?.Range ?? ''
    );
    calls.push(range);
    if (opts.ignoreRange) {
      return {
        ok: true,
        status: 200,
        arrayBuffer: async () => bytes.buffer.slice(0),
      } as unknown as Response;
    }
    const m = /bytes=(\d+)-(\d+)/.exec(range)!;
    const start = Number(m[1]);
    const end = Math.min(Number(m[2]) + 1, bytes.length);
    const slice = bytes.slice(start, end);
    return {
      ok: true,
      status: 206,
      arrayBuffer: async () => slice.buffer,
    } as unknown as Response;
  }) as unknown as typeof fetch;
  return { impl, calls };
};

describe('sniffVideoMeta(MP4 字节嗅探)', () => {
  it('moov 在文件尾(非 faststart):按 atom 头跳过 mdat,读 mvhd v0 与 tkhd 宽高', async () => {
    const mdat = atom('mdat', new Array(5000).fill(7));
    const moov = atom('moov', [
      ...mvhdV0(1000, 5062),
      ...atom('trak', tkhdV0(720, 1280)),
    ]);
    const { impl, calls } = fetchFor([...ftyp, ...mdat, ...moov]);
    await expect(
      sniffVideoMeta('https://media.test/a.mp4', impl)
    ).resolves.toEqual({
      seconds: 5.062,
      width: 720,
      height: 1280,
    });
    // 只拉 atom 头 + moov 本体,没有把 5000 字节的 mdat 拉下来。
    expect(calls.some((r) => r.includes('bytes=0-15'))).toBe(true);
    expect(calls.length).toBeLessThanOrEqual(4);
  });

  it('mvhd v1(64 位时长)与 tkhd v1 布局', async () => {
    const moov = atom('moov', [
      ...mvhdV1(90000, 90000 * 7.5),
      ...atom('trak', tkhdV1(1080, 1920)),
    ]);
    const { impl } = fetchFor([...ftyp, ...moov]);
    await expect(
      sniffVideoMeta('https://media.test/b.mov', impl)
    ).resolves.toEqual({
      seconds: 7.5,
      width: 1080,
      height: 1920,
    });
  });

  it('第一条 trak 没有宽高(音轨)时取下一条', () => {
    const moov = atom('moov', [
      ...mvhdV0(600, 3000),
      ...atom('trak', tkhdV0(0, 0)),
      ...atom('trak', tkhdV0(640, 360)),
    ]);
    expect(parseMoov(Uint8Array.from(moov).subarray(8))).toEqual({
      seconds: 5,
      width: 640,
      height: 360,
    });
  });

  it('服务端不认 Range(回 200 整文件)也能读', async () => {
    const moov = atom('moov', [
      ...mvhdV0(1000, 4000),
      ...atom('trak', tkhdV0(320, 240)),
    ]);
    const { impl } = fetchFor([...ftyp, ...moov], { ignoreRange: true });
    await expect(
      sniffVideoMeta('https://media.test/c.mp4', impl)
    ).resolves.toEqual({
      seconds: 4,
      width: 320,
      height: 240,
    });
  });

  it('非 MP4 容器 / 没有 moov / moov 超封顶 / fetch 抛错 → null,绝不猜', async () => {
    const webm = [0x1a, 0x45, 0xdf, 0xa3, ...new Array(40).fill(0)];
    await expect(sniffVideoMeta('x', fetchFor(webm).impl)).resolves.toBeNull();
    await expect(
      sniffVideoMeta('x', fetchFor([...ftyp, ...atom('mdat', [1, 2, 3])]).impl)
    ).resolves.toBeNull();
    const huge = [...ftyp, ...be32(9 * 1024 * 1024), ...ascii('moov')];
    await expect(sniffVideoMeta('x', fetchFor(huge).impl)).resolves.toBeNull();
    const throwing = (async () => {
      throw new Error('boom');
    }) as unknown as typeof fetch;
    await expect(sniffVideoMeta('x', throwing)).resolves.toBeNull();
  });

  it('单次 Range 请求超时(LQW-171):一条挂住的请求不拖住整条探测,到点回 null', async () => {
    vi.useFakeTimers();
    try {
      let aborted = false;
      // 与真实 fetch 同款行为:abort 信号触发时 reject(AbortError),不然永不 settle。
      const hanging = ((_url: string, init?: RequestInit) => {
        const signal = init?.signal as AbortSignal | undefined;
        return new Promise<Response>((_resolve, reject) => {
          signal?.addEventListener('abort', () => {
            aborted = true;
            reject(new DOMException('aborted', 'AbortError'));
          });
        });
      }) as unknown as typeof fetch;
      const pending = sniffVideoMeta(
        'https://media.test/hangs.mp4',
        hanging,
        1000
      );
      let settled = false;
      void pending.then(() => {
        settled = true;
      });
      await vi.advanceTimersByTimeAsync(999);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await expect(pending).resolves.toBeNull();
      expect(aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
