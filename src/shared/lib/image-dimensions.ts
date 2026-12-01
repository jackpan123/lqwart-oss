/**
 * 图片文件头 → 像素尺寸。零 import 纯函数。
 *
 * 为什么单独开一个模块:同一段解析要被三方吃 —— platform-executor(esbuild
 * 打进 Cloud Run 镜像)、Next 侧、以及存量回填脚本。三方各写一份的下场是
 * 「车道写进库的宽高」和「回填脚本算出的宽高」对同一个字节流给出不同答案,
 * 而这种漂移在数据上肉眼不可见。
 *
 * 为什么这个文件必须零 import(连 type import 也不许):executor 走 esbuild
 * 打包、Next 走自己的 bundler,一旦有 import 就要在两条构建链上各解析一次
 * 依赖树,而 build-services.mjs 的 external 白名单只放行 pg-native ——
 * 任何一条新边都可能在部署时才炸。tests/lib/image-dimensions.test.ts 有一条
 * 机器断言把这条纪律钉死,别为了「就一个工具函数」破例。
 *
 * 校验器**(void 返回,只看魔数与结尾标记,全文 grep width|height 零命中),
 * 抽不出尺寸。从它那里继承下来的只有 ascii() 辅助、「多少头字节够用」的量级
 * 判断、以及 :429-435 那条 exhaustive 分支纪律。
 */

export interface PixelSize {
  width: number;
  height: number;
}

/**
 * 「取多少头字节够解出尺寸」的公认量级,给**上游取头**用
 * (回填脚本的 `Range: bytes=0-65535` 就取这个数)。
 *
 * readImageDimensions 自己**不**按它截断入参:手上已经是完整 buffer 时没有
 * 理由假装看不见 —— 少数带大 ICC/EXIF 段的 JPEG 会把 SOF 顶到 64KB 之后,
 * 截断只会把它们变成「读不出尺寸」。
 */
export const IMAGE_HEADER_PROBE_BYTES = 64 * 1024;

/**
 * 单边像素的合法区间。越界一律当「没读到」而不是钳到边界值。
 *
 * INSERT 就是 PG 的 `integer out of range`,而这条 INSERT 跑在 persist 事务
 * 里 —— 一次已付费产物的持久化会被一个装饰性字段整条回滚。上界取 65535 是
 * 因为四种格式里只有 PNG 的宽高是 32 位(GIF/JPEG 16 位、WebP 14/24 位),
 * 能声明出天文数字的只有它,而真实产物没有一张超过 65535。
 * 钳到边界值(比如把 0xFFFFFFFF 记成 65535)比 NULL 更糟:NULL 是「不知道」,
 * 65535 是一句会被前端拿去算比例的谎话。
 */
const MIN_EDGE = 1;
const MAX_EDGE = 65535;

type ImageFormat = 'png' | 'jpeg' | 'webp' | 'gif';

function ascii(bytes: Uint8Array, start: number, end: number): string {
  let out = '';
  for (let i = start; i < end && i < bytes.length; i += 1) {
    out += String.fromCharCode(bytes[i]);
  }
  return out;
}

/** 大端 16 位。JPEG / PNG 的长度与尺寸字段全是大端。 */
function be16(bytes: Uint8Array, at: number): number {
  return ((bytes[at] << 8) | bytes[at + 1]) >>> 0;
}

/** 大端 32 位。`>>> 0` 不能省:PNG 的 0xFFFFFFFF 经 `<<24` 会变成负数。 */
function be32(bytes: Uint8Array, at: number): number {
  return (
    ((bytes[at] << 24) |
      (bytes[at + 1] << 16) |
      (bytes[at + 2] << 8) |
      bytes[at + 3]) >>>
    0
  );
}

/** 小端 16/24/32 位。GIF 与 WebP 走小端。 */
function le16(bytes: Uint8Array, at: number): number {
  return ((bytes[at] | (bytes[at + 1] << 8)) >>> 0) & 0xffff;
}

function le24(bytes: Uint8Array, at: number): number {
  return (
    ((bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16)) >>> 0) &
    0xffffff
  );
}

function le32(bytes: Uint8Array, at: number): number {
  return (
    (bytes[at] |
      (bytes[at + 1] << 8) |
      (bytes[at + 2] << 16) |
      (bytes[at + 3] << 24)) >>>
    0
  );
}

/**
 * 入参归一。Node 的 Buffer 本身就是 Uint8Array,直接命中第一条。
 * 第三条是跨 realm 兜底:worker/vm 边界上的 ArrayBuffer 走 instanceof 会假
 * 阴性,而这个函数的契约是「拿不到一律 null」,不是「拿不到就当没这回事」。
 */
function asBytes(input: Uint8Array | ArrayBuffer): Uint8Array | null {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (typeof (input as ArrayBuffer | undefined)?.byteLength === 'number') {
    return new Uint8Array(input as ArrayBuffer);
  }
  return null;
}

/**
 * 只按魔数嗅探,**不看 content-type**:供应商回的 content_type 在各适配器的
 * zod 里都是 optional,extForVideo() 对未知类型一律回落 'mp4' —— 按它分支会
 * 把一张 WebP 当视频跳过。字节不会说谎。
 */
function detectFormat(bytes: Uint8Array): ImageFormat | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'png';
  }
  if (
    bytes.length >= 4 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return 'jpeg';
  }
  if (
    bytes.length >= 12 &&
    ascii(bytes, 0, 4) === 'RIFF' &&
    ascii(bytes, 8, 12) === 'WEBP'
  ) {
    return 'webp';
  }
  if (bytes.length >= 10) {
    const header = ascii(bytes, 0, 6);
    if (header === 'GIF87a' || header === 'GIF89a') return 'gif';
  }
  return null;
}

/**
 * PNG:规范强制 IHDR 是第一个 chunk,所以宽高偏移是定死的 16 / 20。
 * 仍然要核一次 chunk type —— 一个「8 字节签名 + 随后全是垃圾」的文件
 * (截断下载、被上游改写成错误页)否则会读出一对煞有介事的垃圾尺寸。
 */
function readPng(bytes: Uint8Array): PixelSize | null {
  if (bytes.length < 24) return null;
  if (ascii(bytes, 12, 16) !== 'IHDR') return null;
  return { width: be32(bytes, 16), height: be32(bytes, 20) };
}

/**
 * JPEG:尺寸只在 SOFn 段里,而 SOFn 前面能垫任意多个 APPn/DQT/DHT 段,
 * 必须逐段跳。三条踩过的坑写在分支上。
 */
function readJpeg(bytes: Uint8Array): PixelSize | null {
  let cursor = 2; // 跳过 SOI(FF D8)
  while (cursor + 1 < bytes.length) {
    if (bytes[cursor] !== 0xff) {
      cursor += 1; // 段间可能有垃圾字节,向前找下一个 FF
      continue;
    }
    // 规范允许在 marker 前垫任意个 0xFF 作填充,连着吃掉。
    let markerAt = cursor + 1;
    while (markerAt < bytes.length && bytes[markerAt] === 0xff) markerAt += 1;
    if (markerAt >= bytes.length) return null;
    const marker = bytes[markerAt];

    // 无载荷的独立 marker(SOI / TEM / RSTn / FF00 填充)后面直接跟下一段。
    // 把它们当「有两字节长度」处理,会把图像数据当长度读,指针一步跑飞。
    if (
      marker === 0x00 ||
      marker === 0xd8 ||
      marker === 0x01 ||
      (marker >= 0xd0 && marker <= 0xd7)
    ) {
      cursor = markerAt + 1;
      continue;
    }
    // 走到 SOS/EOI 还没见到 SOF,后面是熵编码数据,不可能再有尺寸。
    if (marker === 0xda || marker === 0xd9) return null;

    if (markerAt + 2 >= bytes.length) return null;
    const segmentLength = be16(bytes, markerAt + 1);
    // 长度字段把自己那两字节也算在内,所以 < 2 是畸形。这条同时保证指针
    // 单调前进 —— 少了它,一个 length=0 的段就是死循环。
    if (segmentLength < 2) return null;

    // SOFn = C0..CF,**但 C4(DHT)/ C8(JPG 扩展)/ CC(DAC)不是 SOF**。
    // 漏排它们最恶心的地方不是报错,是霍夫曼表的字节几乎总能"读出"一对
    // 看着合理的宽高 —— 静默的错值,比读不出来难查一个数量级。
    const isStartOfFrame =
      marker >= 0xc0 &&
      marker <= 0xcf &&
      marker !== 0xc4 &&
      marker !== 0xc8 &&
      marker !== 0xcc;
    if (isStartOfFrame) {
      // SOF 载荷布局:precision(1) height(2) width(2) …,高在前宽在后。
      if (segmentLength < 7 || markerAt + 7 >= bytes.length) return null;
      return {
        width: be16(bytes, markerAt + 6),
        height: be16(bytes, markerAt + 4),
      };
    }
    cursor = markerAt + 1 + segmentLength;
  }
  return null;
}

/**
 * WebP:三个变体都要认。只认 'VP8 '(有损)会让带 alpha 的 VP8L 与
 * 带动画/EXIF 的 VP8X 静默丢尺寸,而后者恰恰是多家供应商的默认输出形态。
 * 三者的 chunk 头都在 12..16,载荷从 20 起。
 */
function readWebp(bytes: Uint8Array): PixelSize | null {
  if (bytes.length < 16) return null;
  const chunk = ascii(bytes, 12, 16);

  if (chunk === 'VP8 ') {
    // 有损关键帧:载荷 frame tag(3) + 同步码 9D 01 2A(3) + 宽(2) + 高(2)。
    // 宽高各只用低 14 位,高 2 位是缩放系数 —— 不掩掉会读出四倍大的尺寸。
    if (bytes.length < 30) return null;
    if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) {
      return null;
    }
    return {
      width: le16(bytes, 26) & 0x3fff,
      height: le16(bytes, 28) & 0x3fff,
    };
  }

  if (chunk === 'VP8L') {
    // 无损:载荷首字节是 0x2F 签名,其后 4 字节小端里位打包了
    // (宽-1) 14 位 + (高-1) 14 位。存的是减一值,读出来必须 +1。
    if (bytes.length < 25) return null;
    if (bytes[20] !== 0x2f) return null;
    const packed = le32(bytes, 21);
    return {
      width: (packed & 0x3fff) + 1,
      height: ((packed >>> 14) & 0x3fff) + 1,
    };
  }

  if (chunk === 'VP8X') {
    // 扩展:载荷 flags(1) + reserved(3) + (画布宽-1) 24 位小端 + (画布高-1)。
    // 取的是**画布**尺寸,对动画就是每帧的展示尺寸,正是我们要的那个。
    if (bytes.length < 30) return null;
    return { width: le24(bytes, 24) + 1, height: le24(bytes, 27) + 1 };
  }

  return null;
}

/**
 * GIF:逻辑屏幕描述符紧跟 6 字节签名,宽高是小端 16 位。
 * 注意这是**画布**尺寸,与首帧图像描述符里的帧尺寸可以不同 —— 要的是画布。
 */
function readGif(bytes: Uint8Array): PixelSize | null {
  if (bytes.length < 10) return null;
  return { width: le16(bytes, 6), height: le16(bytes, 8) };
}

function guardEdges(size: PixelSize | null): PixelSize | null {
  if (size === null) return null;
  const { width, height } = size;
  if (!Number.isInteger(width) || !Number.isInteger(height)) return null;
  if (width < MIN_EDGE || width > MAX_EDGE) return null;
  if (height < MIN_EDGE || height > MAX_EDGE) return null;
  return { width, height };
}

/**
 * 从图片文件头读像素尺寸。支持 PNG / JPEG / WebP(三变体)/ GIF,其余一律 null。
 *
 * **永不抛异常**是硬契约,不是「尽量」:它跑在内核 persist 的事务路径上,
 * 一次 throw 就会回滚一个字节已经落在 R2、钱已经花掉的产物的持久化,
 * 而 Cloud Tasks 每次重投都会以同样方式失败 —— 一个 job 永远结不了账。
 * 所以任何解析不出来的情况(包括我们没预料到的)都收敛成 null:
 * 宽高是装饰性字段,它不配让 persist 失败。
 */
export function readImageDimensions(
  input: Uint8Array | ArrayBuffer
): PixelSize | null {
  try {
    const bytes = asBytes(input);
    if (bytes === null || bytes.length === 0) return null;
    const format = detectFormat(bytes);
    if (format === null) return null;
    switch (format) {
      case 'png':
        return guardEdges(readPng(bytes));
      case 'jpeg':
        return guardEdges(readJpeg(bytes));
      case 'webp':
        return guardEdges(readWebp(bytes));
      case 'gif':
        return guardEdges(readGif(bytes));
      default: {
        // 显式 switch + never:将来加格式时漏写 case 会在 tsc 处报错,而不是
        // 等到线上「某个格式的产物全都没有宽高」才被发现。
        const exhaustive: never = format;
        return guardEdges(exhaustive);
      }
    }
  } catch {
    // 兜底而非主路径:上面每处读字节都做了长度判断。这层存在的意义是让
    // 「永不抛」对**没枚举到的**错误类也成立。
    return null;
  }
}
