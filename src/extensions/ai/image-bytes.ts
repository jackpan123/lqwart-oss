/**
 * 图像字节嗅探 —— 适配器共用的「返回图到底什么格式」判定。
 *
 * 有些官方 API(b64_json 形)不在响应里回 mime,而字节可能因
 * output_format 参数是 jpeg/webp 而非 png;按请求猜会把 jpeg 当 png 存,
 * 渲染端打不开。按文件头签名判定,与请求参数无关。
 * 识别不出时回落到 png(与「缺省当 png」的历史口径一致)。
 */
const SIGNATURES: {
  contentType: string;
  ext: string;
  check: (bytes: Uint8Array) => boolean;
}[] = [
  {
    contentType: 'image/png',
    ext: 'png',
    check: (bytes) => {
      const magic = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
      return magic.every((value, i) => bytes[i] === value);
    },
  },
  {
    contentType: 'image/jpeg',
    ext: 'jpg',
    check: (bytes) => bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff,
  },
  {
    contentType: 'image/webp',
    ext: 'webp',
    check: (bytes) =>
      bytes.length > 12 &&
      bytes[0] === 0x52 /* R */ &&
      bytes[1] === 0x49 /* I */ &&
      bytes[2] === 0x46 /* F */ &&
      bytes[3] === 0x46 /* F */ &&
      bytes[8] === 0x57 /* W */ &&
      bytes[9] === 0x45 /* E */ &&
      bytes[10] === 0x42 /* B */ &&
      bytes[11] === 0x50 /* P */,
  },
];

export function sniffImageBytes(
  bytes: Uint8Array
): { contentType: string; ext: string } {
  const hit = SIGNATURES.find((entry) => entry.check(bytes));
  return hit
    ? { contentType: hit.contentType, ext: hit.ext }
    : { contentType: 'image/png', ext: 'png' };
}
