/**
 * readImageDimensions 的机器判定(T1)。
 *
 * 三类断言,缺一不可:
 *   ① 真实编码器产物 → 精确尺寸。PNG/JPEG/GIF 三个 fixture 是 macOS sips 从
 *      public/logo.png 缩到 5×3 后的真字节(base64 内联,不落文件、不依赖工具链)。
 *      5×3 是故意的非方形:宽高读反会立刻现形,1×1 永远看不出来。
 *      WebP 三变体本仓无编码器可用(sips 不支持写 webp),按容器规范手工构造。
 *   ② 每条「本来会读出一个看着合理的错值」的坑各来一发(JPEG 的 C4/C8/CC
 *      伪 SOF、WebP 的缩放位、越界宽高)—— 这些错法不会报错,只会静默存错。
 *   ③ 模糊测试:10,000 组随机字节零抛出。这是「永不抛」硬契约的唯一机器判据,
 *      不是凑数 —— 它跑在内核 persist 事务里,一次 throw 回滚的是已付费产物。
 */
import { describe, expect, it } from 'vitest';

import {
  IMAGE_HEADER_PROBE_BYTES,
  readImageDimensions,
} from '@/shared/lib/image-dimensions';

/** sips 从 public/logo.png 缩到 5×3 的真产物。 */
const REAL_PNG_5x3_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAUAAAADCAYAAABbNsX4AAAAAXNSR0IArs4c6QAAAERlWElmTU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAAA6ABAAMAAAABAAEAAKACAAQAAAABAAAABaADAAQAAAABAAAAAwAAAADw6ulRAAAARUlEQVQIHWMUERHh/feP0YuB4b/5//8Mp5iZGbay/Pv3L5mBgdEOKMAEpE3+/WOQYubm5r76/z/TL0ZGBm4GBoYNQJUrAMM5FJQrmOw3AAAAAElFTkSuQmCC';

/** 同上转 JPEG。它的段序是 APP0 → APP1(Exif) → SOF0 → 4×DHT,SOF 前有两个 APPn。 */
const REAL_JPEG_5x3_BASE64 =
  '/9j/4AAQSkZJRgABAQAASABIAAD/4QBMRXhpZgAATU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAAA6ABAAMAAAABAAEAAKACAAQAAAABAAAABaADAAQAAAABAAAAAwAAAAD/wAARCAADAAUDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9sAQwACAgICAgIDAgIDBQMDAwUGBQUFBQYIBgYGBgYICggICAgICAoKCgoKCgoKDAwMDAwMDg4ODg4PDw8PDw8PDw8P/9sAQwECAgIEBAQHBAQHEAsJCxAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQ/90ABAAB/9oADAMBAAIRAxEAPwD9IPhF4N0iXx08TQ1xqI8vVkUbdUvl42MecTjJ56nJxgdAK99/4QjRv+fjU/8AwbX/AP8AJFeW/B7/AJHv4of9hhP/AEWa+gabYH//2Q==';

/** 同上转 GIF。它带一大段 XMP 注释块,但画布宽高恒在签名之后的固定偏移。 */
const REAL_GIF_5x3_BASE64 =
  'R0lGODdhBQADAJEAAAAAABISFP///wAAACH5BAkAAAMAIf8LWE1QIERhdGFYTVD/PHg6eG1wbWV0YSB4bWxuczp4PSJhZG9iZTpuczptZXRhLyIgeDp4bXB0az0iWE1QIENvcmUgNi4wLjAiPgogICA8cmRmOlJERiB4bWxuczpyZGY9Imh0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMiPgogICAgICA8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0iIgogICAgICAgICAgICB4bWxuczpleGlmPSJodHRwOi8vbnMuYWRvYmUuY29tL2V4aWYvMS4wLyI+CiAgICAgICAgIDxleGlmOkNvbG9yU3BhY2U+MTwvZXhpsmY6Q29sb3JTcGFjZT4KICAgICAgICAgPGV4aWY6UGl4ZWxYRGltZW5zaW9uPjU8L2V4aWY6UGl4ZWxYRGltZW5zaW9uPgogICAgICAgICA8ZXhpZjpQaXhlbFlEaW1lbnNpb24+MzwvZXhpZjpQaXhlbFlEaW1lbnNpb24+CiAgICAgIDwvcmRmOkRlc2NyaXB0aW9uPgogICA8L3JkZjpSREY+CjwveDp4bXBtZXRhPgoALAAAAAAFAAMAAAIFXG6HOgUAOw==';

const STUB_PIXEL_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function fromBase64(b64: string): Uint8Array {
  return new Uint8Array(Buffer.from(b64, 'base64'));
}

function asciiBytes(text: string): number[] {
  return [...text].map((ch) => ch.charCodeAt(0));
}

function be32Bytes(value: number): number[] {
  return [
    (value >>> 24) & 0xff,
    (value >>> 16) & 0xff,
    (value >>> 8) & 0xff,
    value & 0xff,
  ];
}

function le32Bytes(value: number): number[] {
  return [
    value & 0xff,
    (value >>> 8) & 0xff,
    (value >>> 16) & 0xff,
    (value >>> 24) & 0xff,
  ];
}

function le24Bytes(value: number): number[] {
  return [value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff];
}

function le16Bytes(value: number): number[] {
  return [value & 0xff, (value >>> 8) & 0xff];
}

function be16Bytes(value: number): number[] {
  return [(value >>> 8) & 0xff, value & 0xff];
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** IHDR 载荷里宽高之后的 5 字节:位深/色彩类型/压缩/过滤/隔行。 */
const IHDR_TAIL = [0x08, 0x06, 0x00, 0x00, 0x00];

/** 一个只有签名 + IHDR 的合法 PNG 头。真解析器只吃到这里为止。 */
function pngHeader(width: number, height: number): Uint8Array {
  return new Uint8Array([
    ...PNG_SIGNATURE,
    ...be32Bytes(13),
    ...asciiBytes('IHDR'),
    ...be32Bytes(width),
    ...be32Bytes(height),
    ...IHDR_TAIL,
  ]);
}

function jpegSegment(marker: number, payload: number[]): number[] {
  const length = payload.length + 2;
  return [0xff, marker, (length >> 8) & 0xff, length & 0xff, ...payload];
}

/** SOF 载荷里宽高之后的部分:分量个数 + 3 个分量 × 3 字节。 */
const SOF_COMPONENTS = [0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11];

/** SOFn 载荷:precision(1) height(2) width(2) components… —— **高在前**。 */
function sofPayload(width: number, height: number): number[] {
  const tail = [...SOF_COMPONENTS, 0x01];
  return [0x08, ...be16Bytes(height), ...be16Bytes(width), ...tail];
}

function jpegBytes(...parts: number[][]): Uint8Array {
  return new Uint8Array([0xff, 0xd8, ...parts.flat()]);
}

const SOS = [0xff, 0xda, 0x00, 0x02];

function webpBytes(fourCC: string, payload: number[]): Uint8Array {
  return new Uint8Array([
    ...asciiBytes('RIFF'),
    ...le32Bytes(4 + 8 + payload.length),
    ...asciiBytes('WEBP'),
    ...asciiBytes(fourCC),
    ...le32Bytes(payload.length),
    ...payload,
  ]);
}

/** VP8 关键帧的 3 字节 start code。它前面的 3 字节 frame tag 与尺寸无关。 */
const VP8_START_CODE = [0x9d, 0x01, 0x2a];
const VP8_FRAME_TAG = [0x50, 0x00, 0x9d];

/** VP8 有损关键帧头。scale 是宽高字段高 2 位的缩放系数,必须被掩掉。 */
function vp8Lossy(width: number, height: number, scale = 0): Uint8Array {
  const encode = (edge: number) => {
    const [lo, hi] = le16Bytes(edge & 0x3fff);
    return [lo, hi | (scale << 6)];
  };
  return webpBytes('VP8 ', [
    ...VP8_FRAME_TAG,
    ...VP8_START_CODE,
    ...encode(width),
    ...encode(height),
    0x00,
    0x00,
  ]);
}

function vp8Lossless(width: number, height: number): Uint8Array {
  const packed = ((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14);
  return webpBytes('VP8L', [0x2f, ...le32Bytes(packed >>> 0), 0x00]);
}

/** VP8X 载荷开头:flags(1) + reserved(3),画布宽高在它之后。 */
const VP8X_FLAGS = [0x10, 0x00, 0x00, 0x00];

function vp8Extended(width: number, height: number): Uint8Array {
  return webpBytes('VP8X', [
    ...VP8X_FLAGS,
    ...le24Bytes(width - 1),
    ...le24Bytes(height - 1),
  ]);
}

/** 逻辑屏幕描述符宽高之后的 3 字节:全局色表打包位 / 背景色 / 像素比。 */
const GIF_SCREEN_TAIL = [0xf7, 0x00, 0x00];

function gifBytes(signature: string, w: number, h: number): Uint8Array {
  return new Uint8Array([
    ...asciiBytes(signature),
    ...le16Bytes(w),
    ...le16Bytes(h),
    ...GIF_SCREEN_TAIL,
  ]);
}

/** 固定种子的 PRNG:模糊测试红了要能原样复现,随机种子会把它变成随机红灯。 */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('readImageDimensions · 真实编码器产物', () => {
  it('PNG:sips 产的 5×3 读出 5×3', () => {
    expect(readImageDimensions(fromBase64(REAL_PNG_5x3_BASE64))).toEqual({
      width: 5,
      height: 3,
    });
  });

  it('JPEG:sips 产的 5×3 读出 5×3(SOF 前隔着 APP0 + Exif 两段)', () => {
    expect(readImageDimensions(fromBase64(REAL_JPEG_5x3_BASE64))).toEqual({
      width: 5,
      height: 3,
    });
  });

  it('GIF:sips 产的 5×3 读出 5×3', () => {
    expect(readImageDimensions(fromBase64(REAL_GIF_5x3_BASE64))).toEqual({
      width: 5,
      height: 3,
    });
  });

  it('stub 的 1×1 PNG 读出 1×1(executor 装箱测试就吃这批字节)', () => {
    expect(readImageDimensions(fromBase64(STUB_PIXEL_PNG_BASE64))).toEqual({
      width: 1,
      height: 1,
    });
  });

  it('ArrayBuffer 与 Node Buffer 两种入参同解', () => {
    const bytes = fromBase64(STUB_PIXEL_PNG_BASE64);
    const buffer = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength
    ) as ArrayBuffer;
    expect(readImageDimensions(buffer)).toEqual({ width: 1, height: 1 });
    expect(readImageDimensions(Buffer.from(bytes))).toEqual({
      width: 1,
      height: 1,
    });
  });
});

describe('readImageDimensions · PNG', () => {
  it('读大尺寸', () => {
    expect(readImageDimensions(pngHeader(1024, 768))).toEqual({
      width: 1024,
      height: 768,
    });
  });

  it('第一个 chunk 不是 IHDR → null(截断下载/错误页不许读出垃圾尺寸)', () => {
    const bad = pngHeader(1024, 768);
    bad[12] = 0x69; // 'IHDR' → 'iHDR'
    expect(readImageDimensions(bad)).toBeNull();
  });

  it('只有 8 字节签名 → null', () => {
    expect(readImageDimensions(pngHeader(4, 4).subarray(0, 8))).toBeNull();
  });

  it('0xFFFFFFFF 越界 → null(照抄会让 int4 列的 INSERT 中止整个 persist 事务)', () => {
    expect(readImageDimensions(pngHeader(0xffffffff, 0xffffffff))).toBeNull();
  });

  it('0 边 → null', () => {
    expect(readImageDimensions(pngHeader(0, 100))).toBeNull();
    expect(readImageDimensions(pngHeader(100, 0))).toBeNull();
  });

  it('65535 收、65536 不收', () => {
    expect(readImageDimensions(pngHeader(65535, 65535))).toEqual({
      width: 65535,
      height: 65535,
    });
    expect(readImageDimensions(pngHeader(65536, 1))).toBeNull();
  });
});

describe('readImageDimensions · JPEG', () => {
  it('SOF0 前垫多个 APPn 仍能读出', () => {
    const bytes = jpegBytes(
      jpegSegment(0xe0, [0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01]),
      jpegSegment(0xe1, new Array(300).fill(0x41)),
      jpegSegment(0xdb, new Array(64).fill(0x10)),
      jpegSegment(0xc0, sofPayload(1024, 512)),
      SOS
    );
    expect(readImageDimensions(bytes)).toEqual({ width: 1024, height: 512 });
  });

  it.each<[string, number]>([
    ['C4 = DHT', 0xc4],
    ['C8 = JPG 扩展', 0xc8],
    ['CC = DAC', 0xcc],
  ])(
    '%s 不是 SOF:它们的载荷几乎总能"读出"一对合理的假宽高',
    (_name, marker) => {
      const bytes = jpegBytes(
        jpegSegment(marker, sofPayload(9999, 8888)), // 伪 SOF 载荷
        jpegSegment(0xc0, sofPayload(640, 480)),
        SOS
      );
      expect(readImageDimensions(bytes)).toEqual({ width: 640, height: 480 });
    }
  );

  it('SOF2(渐进式)同样认', () => {
    const bytes = jpegBytes(jpegSegment(0xc2, sofPayload(300, 200)), SOS);
    expect(readImageDimensions(bytes)).toEqual({ width: 300, height: 200 });
  });

  it('marker 前的 0xFF 填充不影响解析', () => {
    const bytes = jpegBytes(
      [0xff, 0xff, 0xff],
      jpegSegment(0xc0, sofPayload(120, 90)),
      SOS
    );
    expect(readImageDimensions(bytes)).toEqual({ width: 120, height: 90 });
  });

  it('RSTn / TEM 这类无载荷 marker 不会把指针带飞', () => {
    const bytes = jpegBytes(
      [0xff, 0x01, 0xff, 0xd3],
      jpegSegment(0xc0, sofPayload(64, 32)),
      SOS
    );
    expect(readImageDimensions(bytes)).toEqual({ width: 64, height: 32 });
  });

  it('走到 SOS 还没 SOF → null', () => {
    expect(readImageDimensions(jpegBytes(SOS, [0x11, 0x22, 0x33]))).toBeNull();
  });

  it('段长度 < 2 的畸形头 → null 且不死循环', () => {
    const bytes = jpegBytes([0xff, 0xe0, 0x00, 0x00], new Array(64).fill(0x00));
    expect(readImageDimensions(bytes)).toBeNull();
  });

  it('SOF 被截在段中间 → null', () => {
    const full = jpegBytes(jpegSegment(0xc0, sofPayload(200, 100)), SOS);
    expect(readImageDimensions(full.subarray(0, 6))).toBeNull();
  });
});

describe('readImageDimensions · WebP 三变体', () => {
  it('VP8 (有损)', () => {
    expect(readImageDimensions(vp8Lossy(640, 360))).toEqual({
      width: 640,
      height: 360,
    });
  });

  it('VP8 的缩放位被掩掉(不掩会读出四倍大的尺寸)', () => {
    expect(readImageDimensions(vp8Lossy(640, 360, 3))).toEqual({
      width: 640,
      height: 360,
    });
  });

  it('VP8 同步码不对 → null', () => {
    const bytes = vp8Lossy(640, 360);
    bytes[23] = 0x00;
    expect(readImageDimensions(bytes)).toBeNull();
  });

  it('VP8L(无损,带 alpha 的产物走这条)', () => {
    expect(readImageDimensions(vp8Lossless(800, 600))).toEqual({
      width: 800,
      height: 600,
    });
  });

  it('VP8L 的 -1 偏置:1×1 不能读成 0×0', () => {
    expect(readImageDimensions(vp8Lossless(1, 1))).toEqual({
      width: 1,
      height: 1,
    });
  });

  it('VP8X(扩展/动画/带 EXIF 的产物走这条)', () => {
    expect(readImageDimensions(vp8Extended(1920, 1080))).toEqual({
      width: 1920,
      height: 1080,
    });
  });

  it('VP8X 的 24 位画布上界 16777216 越界 → null', () => {
    expect(readImageDimensions(vp8Extended(16777216, 1))).toBeNull();
  });

  it('认不出的 chunk(比如先来一段 ANIM)→ null,不猜', () => {
    expect(
      readImageDimensions(webpBytes('ANIM', new Array(32).fill(0x00)))
    ).toBeNull();
  });

  it('RIFF 头对但整体被截断 → null', () => {
    expect(readImageDimensions(vp8Lossy(640, 360).subarray(0, 20))).toBeNull();
  });
});

describe('readImageDimensions · GIF', () => {
  it('GIF87a / GIF89a 都认', () => {
    expect(readImageDimensions(gifBytes('GIF87a', 320, 240))).toEqual({
      width: 320,
      height: 240,
    });
    expect(readImageDimensions(gifBytes('GIF89a', 320, 240))).toEqual({
      width: 320,
      height: 240,
    });
  });

  it('签名对但不足 10 字节 → null', () => {
    expect(
      readImageDimensions(gifBytes('GIF89a', 320, 240).subarray(0, 9))
    ).toBeNull();
  });
});

describe('readImageDimensions · 非图片一律 null', () => {
  it.each<[string, Uint8Array]>([
    ['空 buffer', new Uint8Array(0)],
    [
      'mp4 的 ftyp box',
      new Uint8Array([
        0x00,
        0x00,
        0x00,
        0x20,
        ...asciiBytes('ftypisom'),
        0x00,
        0x00,
        0x02,
        0x00,
        ...asciiBytes('isomiso2avc1mp41'),
      ]),
    ],
    [
      'SVG 文本',
      new Uint8Array(asciiBytes('<svg width="10" height="20"></svg>')),
    ],
    ['HTML 错误页', new Uint8Array(asciiBytes('<!doctype html><h1>403</h1>'))],
    ['JSON 错误体', new Uint8Array(asciiBytes('{"error":"not found"}'))],
    ['纯 PNG 魔数没有后续', new Uint8Array([0x89, 0x50, 0x4e, 0x47])],
  ])('%s', (_name, bytes) => {
    expect(readImageDimensions(bytes)).toBeNull();
  });
});

describe('readImageDimensions · 契约', () => {
  it('超过探测量级的 buffer 不被自行截断:SOF 在 64KB 之后仍读得出', () => {
    const bytes = jpegBytes(
      jpegSegment(0xe2, new Array(65000).fill(0x41)), // 一段超大 ICC
      jpegSegment(0xe2, new Array(2000).fill(0x41)),
      jpegSegment(0xc0, sofPayload(2048, 1024)),
      SOS
    );
    expect(bytes.length).toBeGreaterThan(IMAGE_HEADER_PROBE_BYTES);
    expect(readImageDimensions(bytes)).toEqual({ width: 2048, height: 1024 });
  });

  it('模糊测试:10,000 组随机字节零抛出,返回值要么 null 要么合法尺寸', () => {
    const random = mulberry32(0x5eed1234);
    const magics: number[][] = [
      [], // 纯随机
      [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
      [0xff, 0xd8, 0xff],
      [...asciiBytes('RIFF'), 0, 0, 0, 0, ...asciiBytes('WEBPVP8 ')],
      [...asciiBytes('RIFF'), 0, 0, 0, 0, ...asciiBytes('WEBPVP8L')],
      [...asciiBytes('RIFF'), 0, 0, 0, 0, ...asciiBytes('WEBPVP8X')],
      [...asciiBytes('GIF89a')],
    ];

    let thrown = 0;
    let firstFailure = '';
    let badShape = 0;

    for (let i = 0; i < 10_000; i += 1) {
      const magic = magics[Math.floor(random() * magics.length)];
      const tail = Math.floor(random() * 96);
      const bytes = new Uint8Array(magic.length + tail);
      bytes.set(magic, 0);
      for (let j = magic.length; j < bytes.length; j += 1) {
        bytes[j] = Math.floor(random() * 256);
      }

      try {
        const size = readImageDimensions(bytes);
        if (size !== null) {
          const ok =
            Number.isInteger(size.width) &&
            Number.isInteger(size.height) &&
            size.width >= 1 &&
            size.width <= 65535 &&
            size.height >= 1 &&
            size.height <= 65535;
          if (!ok) badShape += 1;
        }
      } catch (error) {
        thrown += 1;
        if (firstFailure === '') {
          firstFailure = `#${i} ${Buffer.from(bytes).toString('hex')} → ${String(error)}`;
        }
      }
    }

    expect(firstFailure).toBe('');
    expect(thrown).toBe(0);
    expect(badShape).toBe(0);
  });

});
