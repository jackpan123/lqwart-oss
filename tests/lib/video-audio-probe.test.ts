import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  inspectMp4Audio,
  probeVideoAudioTrack,
} from '@/shared/lib/video-audio-probe';

const join = (...chunks: Uint8Array[]) => {
  const bytes = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let p = 0;
  for (const c of chunks) {
    bytes.set(c, p);
    p += c.length;
  }
  return bytes;
};
const box = (type: string, ...children: Uint8Array[]) => {
  const payload = join(...children),
    bytes = new Uint8Array(payload.length + 8);
  new DataView(bytes.buffer).setUint32(0, bytes.length);
  bytes.set(new TextEncoder().encode(type), 4);
  bytes.set(payload, 8);
  return bytes;
};
const track = (type: string) => {
  const data = new Uint8Array(12);
  data.set(new TextEncoder().encode(type), 8);
  return box('trak', box('mdia', box('hdlr', data)));
};
const moov = (audio: boolean) =>
  box('moov', track('vide'), ...(audio ? [track('soun')] : []));
afterEach(() => vi.unstubAllGlobals());
describe('source audio verification', () => {
  it('distinguishes a video-only MP4 from a real audio/video MP4', () => {
    expect(inspectMp4Audio(moov(false))).toBe('absent');
    expect(inspectMp4Audio(moov(true))).toBe('present');
  });
  it('does not call malformed metadata or audio-only media a silent video', () => {
    expect(inspectMp4Audio(moov(true).subarray(0, 20))).toBe('unknown');
    expect(inspectMp4Audio(box('moov', track('soun')))).toBe('unknown');
    expect(inspectMp4Audio(new Uint8Array(8))).toBe('unknown');
  });
  it('skips a large media body and reads a trailing moov using byte ranges', async () => {
    const head = box('ftyp', new Uint8Array(16));
    const mediaSize = 10_000_000;
    const mdat = new Uint8Array(8);
    new DataView(mdat.buffer).setUint32(0, mediaSize);
    mdat.set(new TextEncoder().encode('mdat'), 4);
    const tail = moov(true);
    const fetcher = vi.fn(async (_url: string, options: RequestInit) => {
      const range = (options.headers as Record<string, string>).Range;
      const start = Number(range.match(/bytes=(\d+)-/)![1]);
      const bytes =
        start === 0
          ? join(head, mdat, new Uint8Array(65536 - head.length - mdat.length))
          : tail;
      return new Response(bytes, {
        status: 206,
        headers: {
          'content-range': `bytes ${start}-${start + bytes.length - 1}/${head.length + mediaSize + tail.length}`,
        },
      });
    });
    vi.stubGlobal('fetch', fetcher);
    expect(
      await probeVideoAudioTrack('https://media.example.com/test.mp4')
    ).toBe('present');
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(
      (fetcher.mock.calls[1][1].headers as Record<string, string>).Range
    ).toMatch(/^bytes=10000024-/);
  });
  it('fails closed when the server ignores a nonzero range or returns the wrong offset', async () => {
    const head = box('ftyp');
    const mdat = new Uint8Array(8);
    new DataView(mdat.buffer).setUint32(0, 10_000_000);
    mdat.set(new TextEncoder().encode('mdat'), 4);
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(new Response(join(head, mdat), { status: 206 }))
        .mockResolvedValueOnce(new Response(moov(true), { status: 200 }))
    );
    expect(
      await probeVideoAudioTrack('https://media.example.com/test.mp4')
    ).toBe('unknown');
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(join(head, moov(true)), {
            status: 206,
            headers: { 'content-range': 'bytes 100-200/300' },
          })
      )
    );
    expect(
      await probeVideoAudioTrack('https://media.example.com/test.mp4')
    ).toBe('unknown');
  });
  it('blocks unreadable or unsupported media instead of adding an empty track', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('CORS');
      })
    );
    expect(
      await probeVideoAudioTrack('https://media.example.com/test.mp4')
    ).toBe('unknown');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3])))
    );
    expect(
      await probeVideoAudioTrack('https://media.example.com/test.webm')
    ).toBe('unknown');
  });
});
