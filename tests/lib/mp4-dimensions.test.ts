/**
 * 且坏数据分支(截断/尺寸自相矛盾)只有合成才造得出来。
 */
import { describe, expect, it } from 'vitest';

import { parseMp4Dimensions } from '@/shared/lib/mp4-dimensions';

function u32(value: number): Uint8Array {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value >>> 0);
  return out;
}

function ascii(text: string): Uint8Array {
  return new Uint8Array([...text].map((ch) => ch.charCodeAt(0)));
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function box(type: string, ...payload: Uint8Array[]): Uint8Array {
  const body = concat(...payload);
  return concat(u32(8 + body.length), ascii(type), body);
}

function tkhd(
  width: number,
  height: number,
  { version = 0, rotated = false }: { version?: 0 | 1; rotated?: boolean } = {}
): Uint8Array {
  const fixedHead = new Uint8Array(version === 1 ? 32 : 20);
  const reserved = new Uint8Array(16); // reserved(8) + layer/group/volume/reserved(8)
  const matrix = new Uint8Array(36);
  const view = new DataView(matrix.buffer);
  if (rotated) {
    // 90° 顺时针:a=0, b=1, c=-1, d=0(16.16)。
    view.setInt32(4, 0x00010000);
    view.setInt32(8, -0x00010000);
  } else {
    view.setInt32(0, 0x00010000); // a
    view.setInt32(16, 0x00010000); // d
  }
  view.setInt32(32, 0x40000000); // w(2.30 恒等项,真实文件都有)
  return box(
    'tkhd',
    new Uint8Array([version, 0, 0, 0]),
    fixedHead,
    reserved,
    matrix,
    u32(width << 16),
    u32(height << 16)
  );
}

const FTYP = box('ftyp', ascii('isom'), u32(512), ascii('isomiso2'));

describe('parseMp4Dimensions', () => {
  it('从 moov→trak→tkhd 解出画幅(moov 在大 mdat 之后也找得到)', () => {
    const file = concat(
      FTYP,
      box('mdat', new Uint8Array(4096)),
      box('moov', box('mvhd', new Uint8Array(100)), box('trak', tkhd(1280, 720)))
    );
    expect(parseMp4Dimensions(file)).toEqual({ width: 1280, height: 720 });
  });

  it('跳过宽高为 0 的音轨,取后面的视频轨', () => {
    const file = concat(
      FTYP,
      box(
        'moov',
        box('trak', tkhd(0, 0)),
        box('trak', tkhd(720, 1280))
      )
    );
    expect(parseMp4Dimensions(file)).toEqual({ width: 720, height: 1280 });
  });

  it('90°/270° 旋转矩阵下交换宽高(竖拍视频不许当横版)', () => {
    const file = concat(
      FTYP,
      box('moov', box('trak', tkhd(1920, 1080, { rotated: true })))
    );
    expect(parseMp4Dimensions(file)).toEqual({ width: 1080, height: 1920 });
  });

  it('tkhd version 1(64 位时间字段)偏移正确', () => {
    const file = concat(
      FTYP,
      box('moov', box('trak', tkhd(854, 480, { version: 1 })))
    );
    expect(parseMp4Dimensions(file)).toEqual({ width: 854, height: 480 });
  });

  it('坏数据一律 null:非 mp4 / 截断 / 盒子 size 比头还短', () => {
    expect(parseMp4Dimensions(ascii('not a video at all'))).toBeNull();
    const truncated = concat(FTYP, box('moov', box('trak', tkhd(1280, 720))));
    expect(parseMp4Dimensions(truncated.slice(0, truncated.length - 6))).toBeNull();
    // size=4 (< 头长 8) 的自相矛盾盒子不许死循环。
    const degenerate = concat(u32(4), ascii('moov'));
    expect(parseMp4Dimensions(degenerate)).toBeNull();
    expect(parseMp4Dimensions(new Uint8Array(0))).toBeNull();
  });
});
