/**
 * 视频时长 / 宽高的纯字节嗅探(MP4 / MOV 的 `moov` → `mvhd` / `tkhd`),**不依赖
 * `<video>` 元素** —— 客户端可用,无依赖。
 *
 * ## 为什么要有这条路
 *
 * 按秒计价的视频面(Edit Video 0090 起、Replace Character 0089、Motion Sync 0087)
 * 靠前端探源片秒数送进提交体;探不出内核按 30 s 上限 fail-closed 收(0087 头注)。
 * 现行探法是造一个 `<video preload=metadata>` 等 `loadedmetadata` —— 而 Chrome 对
 * **后台标签页**推迟媒体加载(自动化窗口、用户切去别的标签页再切回来都算),
 * 8 s 超时后回 null,面上价签按 30 s 报、提交也按 30 s 扣(2026-09-10 Edit Video
 * 验收实测:6 s 片报 5850 = 195 × 30)。lip-sync 的音频那条早就走了字节兜底
 * (#520 / #522,`audio-duration.ts`),视频这条一直没有。
 *
 * ## 实现范围
 *
 * MP4 / MOV(ISO BMFF):顶层 atom 逐个走(`size` 32 位;1 = 后面跟 64 位 largesize;
 * 0 = 到文件尾),找到 `moov` 后整段拉下来(封顶 8MB —— 十几秒的片 moov 几十到
 * 几百 KB;超过封顶回 null 而不是猜),读 `mvhd` 的 timescale / duration(v0 32 位、
 * v1 64 位),再从第一条带宽高的 `trak/tkhd` 读 16.16 定点的 width / height。
 * `moov` 常在文件尾(非 faststart),所以用 Range 请求按 atom 头跳,不整文件下载。
 *
 * 认不出的容器(webm / mkv)、Range 不通、CORS 不通,一律回 `null` —— 永不抛、
 * 拿不到就留 null,绝不猜一个数字填进去(同 `audio-duration.ts`)。
 */

export interface VideoByteMeta {
  seconds: number;
  width: number;
  height: number;
}

const MAX_MOOV_BYTES = 8 * 1024 * 1024;
const MAX_TOP_LEVEL_ATOMS = 64;

/**
 * 单次 Range 请求超时(ms,LQW-171)。调用方(video-form-panel)对整条探测另有
 * 墙钟上限(本地 ~5s / 远端 ~20s),这里是第二层:挂住的单个请求不拖住循环里
 * 后面还没发出的请求 —— 没有这层,一条卡住的 Range 会让 sniffVideoMeta 本身
 * 永不 settle,调用方的墙钟只能靠「不等它」兜底,探测本身仍在裸跑。
 */
const DEFAULT_RANGE_TIMEOUT_MS = 6000;

/** 用 Range 头取 `[start, start + length)`;服务端不认 Range(回 200 整文件)时截前 `length` 字节。 */
async function fetchRange(
  url: string,
  start: number,
  length: number,
  fetchImpl: typeof fetch,
  timeoutMs: number = DEFAULT_RANGE_TIMEOUT_MS
): Promise<Uint8Array | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      headers: { Range: `bytes=${start}-${start + length - 1}` },
      // 同一 URL 若被 <video> 显示过,缓存里是一份无 ACAO 的响应,CORS fetch 会
      // 复用它而 Failed to fetch(media 域不回 Vary: Origin);no-store 绕开。
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const buf = new Uint8Array(await res.arrayBuffer());
    if (res.status === 206) return buf;
    // 200 = 服务端忽略了 Range,整文件回来了;只取我们要的那一段。
    return buf.subarray(start, start + length);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const fourcc = (buf: Uint8Array, at: number): string =>
  String.fromCharCode(buf[at], buf[at + 1], buf[at + 2], buf[at + 3]);

const u32 = (buf: Uint8Array, at: number): number =>
  ((buf[at] << 24) >>> 0) +
  (buf[at + 1] << 16) +
  (buf[at + 2] << 8) +
  buf[at + 3];

const u64 = (buf: Uint8Array, at: number): number =>
  u32(buf, at) * 0x1_0000_0000 + u32(buf, at + 4);

/** 在 `buf[from, to)` 里逐个 child atom 走,回调 (type, bodyStart, bodyEnd)。 */
function walkChildren(
  buf: Uint8Array,
  from: number,
  to: number,
  visit: (type: string, bodyStart: number, bodyEnd: number) => boolean | void
): void {
  let at = from;
  while (at + 8 <= to) {
    let size = u32(buf, at);
    const type = fourcc(buf, at + 4);
    let header = 8;
    if (size === 1) {
      if (at + 16 > to) return;
      size = u64(buf, at + 8);
      header = 16;
    } else if (size === 0) {
      size = to - at;
    }
    if (size < header) return;
    const end = Math.min(to, at + size);
    if (visit(type, at + header, end) === true) return;
    at = end;
  }
}

/** 从整段 `moov` 里读 mvhd / tkhd。拿不到时长回 null;宽高拿不到回 0。 */
export function parseMoov(moov: Uint8Array): VideoByteMeta | null {
  let seconds: number | null = null;
  let width = 0;
  let height = 0;
  walkChildren(moov, 0, moov.length, (type, start, end) => {
    if (type === 'mvhd' && end - start >= 24) {
      const version = moov[start];
      let timescale: number;
      let duration: number;
      if (version === 1) {
        if (end - start < 32) return;
        timescale = u32(moov, start + 20);
        duration = u64(moov, start + 24);
      } else {
        timescale = u32(moov, start + 12);
        duration = u32(moov, start + 16);
      }
      if (timescale > 0 && Number.isFinite(duration)) {
        seconds = duration / timescale;
      }
    } else if (type === 'trak' && width === 0) {
      walkChildren(moov, start, end, (childType, childStart, childEnd) => {
        if (childType !== 'tkhd') return;
        const version = moov[childStart];
        // tkhd 布局:v0 宽在 +76、高在 +80;v1 三个 64 位字段各多 4 字节 → +88 / +92。
        const widthAt = version === 1 ? childStart + 88 : childStart + 76;
        if (widthAt + 8 > childEnd) return;
        const w = u32(moov, widthAt) / 65536;
        const h = u32(moov, widthAt + 4) / 65536;
        if (w > 0 && h > 0) {
          width = Math.round(w);
          height = Math.round(h);
        }
        return true;
      });
    }
  });
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0)
    return null;
  return { seconds, width, height };
}

/**
 * 按 atom 头跳到 `moov`,整段拉下来解析。`fetchImpl` 可注入(单测)。
 * 非 MP4 / MOV(首个 atom 不是 ftyp 也不是 moov / mdat / free / wide)直接回 null。
 */
export async function sniffVideoMeta(
  url: string,
  fetchImpl: typeof fetch = fetch,
  requestTimeoutMs: number = DEFAULT_RANGE_TIMEOUT_MS
): Promise<VideoByteMeta | null> {
  let offset = 0;
  for (let i = 0; i < MAX_TOP_LEVEL_ATOMS; i += 1) {
    const head = await fetchRange(url, offset, 16, fetchImpl, requestTimeoutMs);
    if (!head || head.length < 8) return null;
    let size = u32(head, 0);
    const type = fourcc(head, 4);
    let header = 8;
    if (size === 1) {
      if (head.length < 16) return null;
      size = u64(head, 8);
      header = 16;
    }
    if (
      i === 0 &&
      !['ftyp', 'moov', 'mdat', 'free', 'wide', 'skip'].includes(type)
    ) {
      return null;
    }
    if (type === 'moov') {
      // size 0 = 到文件尾:没有长度就没法封顶,不猜。
      if (size === 0 || size > MAX_MOOV_BYTES) return null;
      const moov = await fetchRange(
        url,
        offset + header,
        size - header,
        fetchImpl,
        requestTimeoutMs
      );
      if (!moov || moov.length < size - header) return null;
      return parseMoov(moov);
    }
    if (size === 0) return null; // 到文件尾还没见到 moov
    if (size < header) return null;
    offset += size;
  }
  return null;
}
