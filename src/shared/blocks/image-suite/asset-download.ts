/**
 * 资产下载的客户端一侧(单个 + 批量)。对应端点:`GET /api/assets/[id]/download`。
 *
 * 调用点有三处:卡片 ⋮ 菜单的 `asset-card-menu-download`、详情弹层的
 * `asset-detail-download`、批量条的 `asset-bulk-download`。三处只有一份实现。
 *
 * ## 为什么必须先 fetch,不能直接 `<a href="/api/assets/x/download" download>`
 *
 * 那个端点失败时回的是 ErrorEnvelope(401/404/500 + JSON),而**同源的
 * `<a download>` 会把回来的东西照单全收地存成文件** —— 用户会得到一个名叫
 * `sunset.png`、内容是 `{"success":false,…}` 的文件,而且界面上一点异常都没有。
 * 先 fetch 一次才能读到 `response.ok`,把失败变成一句能看见的话。
 *
 * ## 为什么退而求其次用 blob,而不是流式落盘
 *
 * 浏览器里没有「把响应流直接写进用户磁盘」的通用 API(`showSaveFilePicker` 只有
 * Chromium 有,而且每个文件都要一次用户手势 —— 串行批量下载天然没有)。所以这里
 * 是 `response.blob()`:同一时刻**只有一条**资产在内存里(批量是串行的),代价可控。
 *
 * ## 文件名为什么还要在客户端解析一遍
 *
 * 一旦换成 `blob:` URL,服务端那条 `content-disposition` 就跟着没了 —— `download`
 * 属性必须由我们显式填,否则存下来的是一串 uuid。所以这里把响应头里的文件名解析
 * 出来再填回去,和端点那侧的双写(`filename` + `filename*`)一一对应。
 * 顺带一提:能读到这个响应头正是**同源**换来的 —— 跨域 fetch 下
 * `content-disposition` 不在 CORS 安全清单里,`headers.get()` 只会回 null。
 *
 * ## 为什么不给 fetch 加超时
 *
 * 仓库里别处的写请求都挂了 `AbortSignal.timeout`,这里**故意没有**:那个信号掐的
 * 是整段生命周期,包括正在流的 body。一条 80MB 的视频下到一半被超时掐掉,用户看到
 * 的是「下载失败」,而其实一切正常,只是他的网慢。
 *
 * ## 已知的、无法在代码里兜住的一条
 *
 * Chrome 会在批量的第二个文件时弹「此网站想要下载多个文件」。用户点拒绝之后,后续
 * 的 `link.click()` 会被静默吞掉 —— 浏览器不给任何回执,我们**测不出来**,于是会把
 * 它算作成功。这是方案 §2.9 选「逐个下载而不是 Worker 打 zip」时就接受的代价。
 */

/** 一次批量最多发多少条(方案 §2.9)。 */
export const ASSET_DOWNLOAD_MAX = 50;

/**
 * 两条之间的间隔。给浏览器留出把上一条挂进下载队列的时间 —— 贴着发时 Chrome 会
 * 把连发的几条当成一次并吞掉其中几条。
 */
export const ASSET_DOWNLOAD_GAP_MS = 200;

/**
 * `blob:` URL 的回收延迟。点完立刻 revoke 会撤在下载真正接手之前,在 Safari 上
 * 表现为「点了没反应」。这一小段延迟换的是确定性,不是 200ms 的内存。
 */
const REVOKE_DELAY_MS = 1000;

export type AssetDownloadFailure = 'unauthenticated' | 'not_found' | 'failed';

export type AssetDownloadResult =
  | { ok: true; id: string }
  | { ok: false; id: string; reason: AssetDownloadFailure };

export interface AssetDownloadBatchResult {
  /** 已经落到用户磁盘上的(见头注最后一段:浏览器拒绝多文件下载时测不出来)。 */
  completed: string[];
  failed: { id: string; reason: AssetDownloadFailure }[];
  /** 一次都没发出去的:超过 `max` 的那截尾巴,以及提前中止后剩下的。 */
  skipped: string[];
  /** 提前中止的原因;null = 整批跑完了。 */
  stoppedBy: AssetDownloadFailure | null;
}

export interface AssetDownloadBatchOptions {
  max?: number;
  gapMs?: number;
  /** 进度回调(已处理条数 / 总条数),用来给批量条上锁与显示计数。 */
  onProgress?: (done: number, total: number) => void;
}

/**
 * 失败文案。每条都带下一步动作 —— 与 `asset-collection-dialog.tsx` 的
 * `COLLECTION_FAILURE_COPY` 同一条家法:一句 "Something went wrong" 不能让用户
 * 做任何事。写成 `Record<AssetDownloadFailure, …>`,将来多分出一种失败时这里当场
 * tsc 红,而不是悄悄落进兜底桶。
 */
const FAILURE_MESSAGE: Record<AssetDownloadFailure, string> = {
  unauthenticated: 'Sign in to download.',
  not_found: 'This asset is already gone.',
  failed: 'Could not download the file. Try again.',
};

export function assetDownloadFailureMessage(
  reason: AssetDownloadFailure
): string {
  return FAILURE_MESSAGE[reason];
}

/** 端点地址的唯一出处。id 一律编码:它进的是 pathname。 */
export function assetDownloadUrl(id: string): string {
  return `/api/assets/${encodeURIComponent(id)}/download`;
}

function classifyDownloadFailure(status: number): AssetDownloadFailure {
  if (status === 401) return 'unauthenticated';
  // 端点把「不存在」与「不是你的」合并成同一个 404,这里不许再分开。
  if (status === 404) return 'not_found';
  return 'failed';
}

function decodeRfc5987(raw: string): string | null {
  try {
    return decodeURIComponent(raw) || null;
  } catch {
    // 解析的是外部字节:坏百分号编码不该把整次下载变成异常,退回 ASCII 那一半。
    return null;
  }
}

/**
 * 从 `content-disposition` 取文件名。先认 `filename*=UTF-8''…`(中文/emoji 标题
 * 的正解),再退回带引号的 ASCII 那一半 —— 顺序与端点写头的顺序刚好相反,因为
 * 这里要的是**信息量最大**的那一份。
 */
function filenameFromDisposition(header: string | null): string | null {
  if (!header) return null;

  const extended = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(header);
  if (extended) {
    const decoded = decodeRfc5987(extended[1].trim());
    if (decoded) return decoded;
  }

  const quoted = /filename\s*=\s*"([^"]*)"/i.exec(header);
  if (quoted) return quoted[1].trim() || null;

  const bare = /filename\s*=\s*([^;]+)/i.exec(header);
  return bare ? bare[1].trim() || null : null;
}

/** 建一个隐形 `<a>` 点一下 —— 浏览器里触发「另存为」的唯一通用手法。 */
export function saveBlob(blob: Blob, filename: string): void {
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), REVOKE_DELAY_MS);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

/**
 * 下载一条。
 *
 * @param fallbackName 响应头没给文件名时用的名字(调用方一般传标题)。再退一步
 *   才是 asset id —— id 一定是个合法文件名,而空字符串会让浏览器存成 `download`。
 */
export async function downloadAsset(
  id: string,
  fallbackName?: string
): Promise<AssetDownloadResult> {
  let response: Response;
  try {
    response = await fetch(assetDownloadUrl(id), {
      cache: 'no-store',
      credentials: 'same-origin',
    });
  } catch {
    // 断网 / 被拦截。这里没有可分辨的信息,不猜。
    return { ok: false, id, reason: 'failed' };
  }

  if (!response.ok) {
    return { ok: false, id, reason: classifyDownloadFailure(response.status) };
  }

  let blob: Blob;
  try {
    blob = await response.blob();
  } catch {
    // 流到一半断了。`response.ok` 早就是 true 了,只有读 body 才会发现。
    return { ok: false, id, reason: 'failed' };
  }

  const filename =
    filenameFromDisposition(response.headers.get('content-disposition')) ??
    fallbackName ??
    id;
  saveBlob(blob, filename);
  return { ok: true, id };
}

/**
 * 按裸 URL 下载一张图(Edit Image 画布的 Download 按钮走这里)。与
 * `downloadAsset` 的差别:没有资产 id,也读不到 `content-disposition`(那是
 * 同源才有的,见头注),文件名直接取 URL 末段 —— 媒体桶的 key 天然是合法
 * 文件名。跨域 fetch 依赖 media 域的 CORS(docs/ops/r2-cors.json);失败回
 * false,由调用方兜底(如 window.open 原图)。
 */
export async function downloadImageFromUrl(
  url: string,
  fallbackName = 'image.png'
): Promise<boolean> {
  let response: Response;
  try {
    response = await fetch(url, { cache: 'no-store' });
  } catch {
    return false;
  }
  if (!response.ok) return false;

  let blob: Blob;
  try {
    blob = await response.blob();
  } catch {
    return false;
  }

  const tail = url.split('?')[0].split('/').pop() ?? '';
  saveBlob(blob, tail || fallbackName);
  return true;
}

/**
 * 批量下载:**逐个打同一个端点,不打 zip**(方案 §2.9 —— zip 即使 store 模式也要
 * 对每个字节算 CRC32,等于把整批字节压进单次 Worker 的 CPU 预算,混进一个大视频
 * 就整批崩且无断点续传)。
 *
 * 串行有三个理由,少一个都还得串:并发下载会让 N 条资产同时进内存;浏览器对同源
 * 并发连接本来就有上限,并发只是把等待挪个地方;而 Chrome 的多文件下载授权提示
 * 在连发时更容易把后面几条一起吞掉。
 *
 * 401 直接中止整批 —— 会话没了,剩下 49 条只会以同样的方式失败,那是 49 次白跑的
 * 往返和 49 条一模一样的报错。404 不中止:某一条没了不代表下一条也没了。
 *
 * 返回值满足 `completed + failed + skipped === 去重后的 ids`,调用方据此一次
 * toast 说清楚,不必自己数。
 */
export async function downloadAssets(
  ids: readonly string[],
  options: AssetDownloadBatchOptions = {}
): Promise<AssetDownloadBatchResult> {
  const {
    max = ASSET_DOWNLOAD_MAX,
    gapMs = ASSET_DOWNLOAD_GAP_MS,
    onProgress,
  } = options;

  // 去重:同一个 id 发两次会存成 `foo.png` 和 `foo (1).png`,用户只会当成 bug。
  const unique = [...new Set(ids)];
  const queue = unique.slice(0, max);
  const result: AssetDownloadBatchResult = {
    completed: [],
    failed: [],
    skipped: unique.slice(max),
    stoppedBy: null,
  };

  for (let position = 0; position < queue.length; position += 1) {
    const id = queue[position];
    const one = await downloadAsset(id);

    if (one.ok) {
      result.completed.push(id);
    } else {
      result.failed.push({ id, reason: one.reason });
      if (one.reason === 'unauthenticated') {
        result.stoppedBy = one.reason;
        result.skipped.unshift(...queue.slice(position + 1));
        break;
      }
    }

    onProgress?.(position + 1, queue.length);
    // 最后一条后面不必再等,那只是让用户多盯 200ms 的转圈。
    if (gapMs > 0 && position < queue.length - 1) await sleep(gapMs);
  }

  return result;
}
