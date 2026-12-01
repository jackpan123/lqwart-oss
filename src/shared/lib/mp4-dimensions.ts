/**
 * 从 MP4 字节里解析视频画幅(width/height)。
 *
 * 为什么自己解析而不是上 ffprobe/mediainfo:我们只要两个整数,而这两个整数
 * 就躺在 `moov → trak → tkhd` 盒子的最后 8 个字节里(16.16 定点)。executor
 * 落库前手里本来就有完整文件字节,零额外依赖、零额外下载。
 *
 * 两个不显眼但必要的处理:
 * - **旋转矩阵**:手机拍摄/部分供应商产物把未旋转的编码尺寸 + 90°/270° 矩阵
 *   写进 tkhd,播放器按矩阵转 —— 不看矩阵会把竖版视频当横版。
 * - **跳过音轨**:音频 trak 的 tkhd 宽高是 0,取第一个非零的视频轨。
 *
 * 任何一步越界/结构不符都返回 null —— 宽高是展示层的锦上添花,解析失败不该
 * 影响资产落库(调用方拿 null 走既有的缺尺寸兜底)。
 */

export interface Mp4Dimensions {
  width: number;
  height: number;
}

/** 盒子头:8 字节(size+type),size===1 时再跟 8 字节 largesize。 */
interface BoxHeader {
  type: string;
  /** 盒子总长(含头)。0 = 到文件末尾。 */
  size: number;
  /** 头部字节数(8 或 16)。 */
  headerSize: number;
}

function readBoxHeader(view: DataView, offset: number): BoxHeader | null {
  if (offset + 8 > view.byteLength) return null;
  let size = view.getUint32(offset);
  const type = String.fromCharCode(
    view.getUint8(offset + 4),
    view.getUint8(offset + 5),
    view.getUint8(offset + 6),
    view.getUint8(offset + 7)
  );
  let headerSize = 8;
  if (size === 1) {
    if (offset + 16 > view.byteLength) return null;
    // 64 位 largesize。视频文件不会真用到 2^53 以上,Number 足够。
    size = Number(view.getBigUint64(offset + 8));
    headerSize = 16;
  } else if (size === 0) {
    size = view.byteLength - offset;
  }
  // 比头还短的 size 是坏数据,继续走会原地死循环。
  if (size < headerSize) return null;
  return { type, size, headerSize };
}

/** 在 [start, end) 里找第一个指定类型的盒子,返回其 payload 区间。 */
function findBox(
  view: DataView,
  start: number,
  end: number,
  type: string
): { start: number; end: number } | null {
  let offset = start;
  while (offset + 8 <= end) {
    const header = readBoxHeader(view, offset);
    if (!header) return null;
    const boxEnd = offset + header.size;
    if (boxEnd > end) return null;
    if (header.type === type) {
      return { start: offset + header.headerSize, end: boxEnd };
    }
    offset = boxEnd;
  }
  return null;
}

/** 解析单个 tkhd payload,音轨(宽高为 0)返回 null。 */
function readTkhd(
  view: DataView,
  start: number,
  end: number
): Mp4Dimensions | null {
  if (start + 4 > end) return null;
  const version = view.getUint8(start);
  // v0: 4+4+4+4+4 = 20 字节定长头;v1 的三个时间字段是 64 位 → 32 字节。
  const fixedHead = version === 1 ? 32 : 20;
  // version+flags(4) + 定长头 + reserved(8) + layer/group/volume/reserved(8)
  // + matrix(36) + width(4) + height(4)
  const matrixOffset = start + 4 + fixedHead + 8 + 8;
  const sizeOffset = matrixOffset + 36;
  if (sizeOffset + 8 > end) return null;

  // 16.16 定点,取整数部分即可(没有半像素的视频)。
  const width = view.getUint32(sizeOffset) >>> 16;
  const height = view.getUint32(sizeOffset + 4) >>> 16;
  if (width === 0 || height === 0) return null;

  /*
   * 旋转判定只看矩阵的 a/d 两项(16.16 有符号):正着放时 a、d 非零;
   * 90°/270° 时 a=d=0、旋转分量落在 b/c 上 —— 此时 tkhd 里存的是编码尺寸,
   * 展示尺寸要交换。不追求识别任意仿射,只治真实世界的四个直角。
   */
  const a = view.getInt32(matrixOffset);
  const d = view.getInt32(matrixOffset + 16);
  const rotated = a === 0 && d === 0;
  return rotated ? { width: height, height: width } : { width, height };
}

export function parseMp4Dimensions(
  bytes: Uint8Array | ArrayBuffer
): Mp4Dimensions | null {
  // 与 image-dimensions.ts 同一条纪律:**永不抛异常**。它跑在 executor 的
  // persist 步骤里,一次 throw 会让「字节已在 R2、钱已花掉」的持久化失败,
  // 且 Cloud Tasks 每次重投都会在同一字节上同样失败。逐处都做了边界检查,
  // 这层 try 是对「检查漏了一处」的最后保险,不是控制流。
  try {
    const view =
      bytes instanceof ArrayBuffer
        ? new DataView(bytes)
        : new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

    const moov = findBox(view, 0, view.byteLength, 'moov');
    if (!moov) return null;

    // moov 里可能有多条 trak(视频轨 + 音轨),逐条找第一个有宽高的。
    let offset = moov.start;
    while (offset + 8 <= moov.end) {
      const header = readBoxHeader(view, offset);
      if (!header) return null;
      const boxEnd = offset + header.size;
      if (boxEnd > moov.end) return null;
      if (header.type === 'trak') {
        const tkhd = findBox(view, offset + header.headerSize, boxEnd, 'tkhd');
        if (tkhd) {
          const dims = readTkhd(view, tkhd.start, tkhd.end);
          if (dims) return dims;
        }
      }
      offset = boxEnd;
    }
    return null;
  } catch {
    return null;
  }
}
