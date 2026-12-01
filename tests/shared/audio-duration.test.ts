/**
 * `readAudioDurationMs` 的字节级回归。
 *
 * 用**合成**的最小容器而不是压一段真音频进仓库:两个用例各自只有几十字节,
 * 而校验的正是唯一会出错的那部分 —— 头部字段的偏移与算式。
 *
 * 基线来自真实产物:写这段时拿 fal 的两个官方示例(ElevenLabs 的 mp3 与
 * lyria2 的 wav)与 macOS `afinfo` 对过,两边都只差 0.2ms。那两个文件没进仓库
 * (一个 6MB),所以这里用合成字节把同一套算式钉住。
 */
import { describe, expect, it } from 'vitest';

import { readAudioDurationMs } from '@/shared/lib/audio-duration';

/** 最小 RIFF/WAVE:fmt (16B) + data,采样率与声道由调用方给。 */
function wav(opts: {
  sampleRate: number;
  channels: number;
  bits: number;
  seconds: number;
}): Uint8Array {
  const byteRate = (opts.sampleRate * opts.channels * opts.bits) / 8;
  const dataBytes = Math.round(byteRate * opts.seconds);
  const buf = new Uint8Array(44 + dataBytes);
  const view = new DataView(buf.buffer);
  const ascii = (at: number, s: string) => {
    for (let i = 0; i < s.length; i += 1) buf[at + i] = s.charCodeAt(i);
  };
  ascii(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  view.setUint32(16, 16, true); // fmt chunk size
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, opts.channels, true);
  view.setUint32(24, opts.sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, (opts.channels * opts.bits) / 8, true);
  view.setUint16(34, opts.bits, true);
  ascii(36, 'data');
  view.setUint32(40, dataBytes, true);
  return buf;
}

/**
 * 最小 MPEG1 Layer III 帧头 + 填充。
 * 0xFF 0xFB = sync + MPEG1 + LayerIII + no CRC;第三字节高 4 位是码率索引
 * (9 = 128kbps),接着 2 位采样率索引(0 = 44100)。
 */
function mp3(opts: { bytes: number; withId3?: boolean }): Uint8Array {
  const id3 = opts.withId3 ? 10 + 100 : 0;
  const buf = new Uint8Array(id3 + opts.bytes);
  if (opts.withId3) {
    buf[0] = 0x49; // 'I'
    buf[1] = 0x44; // 'D'
    buf[2] = 0x33; // '3'
    buf[3] = 3;
    // syncsafe size = 100
    buf[6] = 0;
    buf[7] = 0;
    buf[8] = 0;
    buf[9] = 100;
  }
  buf[id3] = 0xff;
  buf[id3 + 1] = 0xfb;
  buf[id3 + 2] = 0x90; // bitrate idx 9 (128k), sample rate idx 0 (44100)
  buf[id3 + 3] = 0x00; // stereo
  return buf;
}

describe('readAudioDurationMs', () => {
  it('reads WAV from the fmt byte rate and the data chunk length', () => {
    // lyria2 的产物形状:48kHz / stereo / 16bit。
    const buf = wav({ sampleRate: 48000, channels: 2, bits: 16, seconds: 30 });
    expect(readAudioDurationMs(buf, 'audio/wav')).toBe(30_000);
  });

  it('reads WAV for mono 8-bit too (byte rate, not a hard-coded shape)', () => {
    const buf = wav({ sampleRate: 22050, channels: 1, bits: 8, seconds: 2 });
    expect(readAudioDurationMs(buf, 'audio/wav')).toBe(2000);
  });

  it('estimates CBR MP3 from the first frame header', () => {
    // 128kbps → 16000 B/s;160000 字节 ≈ 10s(ElevenLabs 默认就是这一档)。
    const got = readAudioDurationMs(mp3({ bytes: 160_000 }), 'audio/mpeg');
    expect(got).not.toBeNull();
    expect(Math.abs((got as number) - 10_000)).toBeLessThan(50);
  });

  it('skips an ID3v2 tag before looking for the first frame', () => {
    const got = readAudioDurationMs(
      mp3({ bytes: 160_000, withId3: true }),
      'audio/mpeg'
    );
    expect(got).not.toBeNull();
    expect(Math.abs((got as number) - 10_000)).toBeLessThan(50);
  });

  it('sniffs by magic bytes when the content-type is missing or opaque', () => {
    // 供应商 CDN 给的 content-type 不一定可信(isOpaqueContentType 的理由)。
    const w = wav({ sampleRate: 44100, channels: 2, bits: 16, seconds: 1 });
    expect(readAudioDurationMs(w)).toBe(1000);
    expect(readAudioDurationMs(w, 'application/octet-stream')).toBe(1000);
  });

  it('returns null rather than throwing on junk, and never guesses', () => {
    expect(readAudioDurationMs(new Uint8Array(0))).toBeNull();
    expect(readAudioDurationMs(new Uint8Array(64))).toBeNull();
    // 一段 png 头:认不出就是认不出,不许回落成某个秒数。
    expect(
      readAudioDurationMs(
        new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0])
      )
    ).toBeNull();
  });
});
