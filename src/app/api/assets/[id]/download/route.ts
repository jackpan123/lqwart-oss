/**
 * GET /api/assets/[id]/download —— 全仓唯一不走 `itemJson` 的成功返回(端点 4)。
 *
 * ## 一、为什么必须同源转发,而不是把公开 URL 甩给前端
 *
 * R2 对象在 媒体域 上本就公开可读,直接 `<a href=公开URL download>`
 * 看起来能省掉这一跳 —— 但**跨域的 `<a download>` 的 filename 会被浏览器整个
 * 忽略**,用户批量下载 18 张图会得到 18 个叫 `o0.png` / `o1.png` 的文件,而且
 * 全都撞名。同源转发是拿回文件名控制权的唯一办法。
 *
 * ## 二、绝不接受客户端给的任意 URL
 *
 * 那个端点收客户端任意 URL(半个开放代理),靠 `node:dns/promises` 反解私网
 * 上游 URL 由 `assetUrl(target.r2Key)` 从库里的键拼出,SSRF 面为零。
 *
 * ## 三、流转发,不进内存
 *
 * `new Response(upstream.body, …)` 直接把上游的 ReadableStream 接出去,内存
 * 占用 O(1) —— `await upstream.arrayBuffer()` 会把一整条视频读进 Worker 的
 * 内存里,那是 128MB 的硬墙。
 *
 * ## 四、不限流(方案 §2.9)
 *
 * `rate-limit.ts` 的 key 含 pathname,18 个 id 就是 18 个 key,加了也拦不住
 * 批量;而这批对象在公开域上无需登录即可读,端点限流保护不了任何东西。真正
 * 的防线是 Cloudflare 面板那三条(Hotlink Protection / 边缘限速 /
 *
 * ## 五、批量下载是逐个打这个端点,不在这里打 zip
 *
 * ZIP 即使 store 模式也要对每个字节算 CRC32,等于把整批字节压进单次 Worker 的
 * CPU/时间预算,混进一个大视频就整批崩且无断点续传;仓库也零 zip 依赖。代价
 * 是 Chrome 会弹一次「此网站想要下载多个文件」授权,可以接受。
 */
import { assetUrl } from '@/shared/blocks/image-suite/asset-url';
import { errorJson } from '@/shared/lib/bff-envelope';
import {
  getAssetDownloadTarget,
  type AssetDownloadTarget,
} from '@/shared/models/media-asset';
import { getActiveOwner, getSignUser } from '@/shared/models/user';

/** 文件名主体的长度闸。留足够长的可读名,又不至于撞上文件系统的 255 字节。 */
const MAX_BASENAME_LENGTH = 80;

/**
 * `content_type` → 扩展名的兜底表。
 *
 * 只在 `r2_key` 本身没有扩展名时才用得上(内核写的键形如
 * `gen/{jobId}/a{attempt}/o0.png`,本来就带)。表里查不到就不加扩展名 ——
 * 编一个错的扩展名比没有扩展名伤害大:双击打不开,而用户会以为文件坏了。
 */
const EXTENSION_BY_CONTENT_TYPE: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'audio/mpeg': '.mp3',
  'audio/mp4': '.m4a',
  'audio/wav': '.wav',
};

/**
 * 扩展名优先从 `r2_key` 取 —— 那是对象在桶里真实的样子,而 `content_type`
 * 是我们自己写进去的一列元数据,两者不一致时前者才是事实。
 */
function extensionOf(target: AssetDownloadTarget): string {
  const fromKey = /\.[A-Za-z0-9]{1,8}$/.exec(target.r2Key);
  if (fromKey) return fromKey[0].toLowerCase();

  // content_type 可能带参数(`image/png; charset=…`),切掉再查表。
  const mime = target.contentType.split(';')[0].trim().toLowerCase();
  return EXTENSION_BY_CONTENT_TYPE[mime] ?? '';
}

/**
 * 文件名主体。`title` 是用户可控输入,所以这里的清洗是必需的而非美化:
 *
 * - 路径分隔符 `/` `\` 必须去掉,否则 `content-disposition` 里出现一个相对
 *   路径,历史上是浏览器的目录穿越面;
 * - Windows 保留字符 `<>:"|?*` 会让保存直接失败;
 * - 控制字符(含 CR/LF)会把响应头劈成两行 —— 这是 header injection。
 *
 * 清洗后为空(标题全是这些字符)就退回 asset id:id 一定是可用文件名。
 */
function baseNameOf(target: AssetDownloadTarget): string {
  const cleaned = (target.title ?? '')
    // 控制字符段写成显式码点区间而不是 \p{Cc}:这是安全清洗不是美化,
    // 读的人要一眼看见它盖住 NUL–US 与 DEL,而不是去查 Unicode 类表。
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/[/\\<>:"|?*]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_BASENAME_LENGTH)
    .trim();

  return cleaned || target.id;
}

/**
 * RFC 5987 的百分号编码。
 *
 * `encodeURIComponent` 单独用是不够的:它把 `!'()*-._~` 原样留着,而其中
 * `'` `(` `)` `*` 不在 attr-char 里 —— 尤其那个单引号,它正是
 * `UTF-8''<value>` 里的分隔符,不转义就能把参数劈开。
 */
function encodeRfc5987(value: string): string {
  return encodeURIComponent(value).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

/**
 * `content-disposition` 双写(方案 §2.9)。
 *
 * `filename=` 是纯 ASCII 回退,给不认 RFC 5987 的老客户端;`filename*=` 才是
 * 中文/emoji 标题的正解。两个都发,现代浏览器一律优先取后者。ASCII 那一半
 * 把非可打印 ASCII 整个换成 `_` —— 不是省略,是因为 quoted-string 里放非
 * ASCII 字节的行为各家浏览器不一致,乱码文件名比下划线更难认。
 */
function contentDisposition(filename: string): string {
  const ascii = filename.replace(/[^\u0020-\u007e]/g, '_').replace(/["\\]/g, '');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeRfc5987(filename)}`;
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) {
      return errorJson('unauthenticated', 'sign in required');
    }
    // 当前归属主体(团队工作区第二期):Personal 时 ownerId === user.id,行为不变。
    const owner = (await getActiveOwner()) ?? {
      ownerType: 'user' as const,
      ownerId: user.id,
    };

    const { id } = await params;
    const target = await getAssetDownloadTarget(user.id, id, {
      ownerId: owner.ownerId,
    });
    // 越权与不存在同形 404:模型层已经把两者合并,这里不许再分开报。
    if (!target) {
      return errorJson('not_found', 'asset not found');
    }

    const source = assetUrl(target.r2Key);
    if (!source) {
      // 只可能是 NEXT_PUBLIC_MEDIA_BASE_URL 没内联进构建 —— 那是部署故障,
      // 不是「这条资产不存在」,绝不能借 404 把它伪装成一个合理的空结果。
      console.error(
        '[api/assets/:id/download] media base url is not configured'
      );
      return errorJson('internal', 'asset download failed');
    }

    const upstream = await fetch(source);
    if (!upstream.ok || !upstream.body) {
      /*
       * 库里有行、桶里没对象 —— 这是我们自己的数据完整性问题,回 500 而不是
       * 404:后者会告诉用户「你没有这个资产」,而他明明在列表里看得见它。
       */
      console.error(
        '[api/assets/:id/download] upstream fetch failed',
        upstream.status,
        target.r2Key
      );
      return errorJson('internal', 'asset download failed');
    }

    const headers = new Headers({
      // content_type 取库里那一列而不是上游响应头:R2 上传时写错 mime 的
      // 对象会让浏览器把 png 当成 octet-stream 存,而库里这列是内核写的。
      'content-type': target.contentType,
      'content-disposition': contentDisposition(
        `${baseNameOf(target)}${extensionOf(target)}`
      ),
      // 手写而不是借 itemJson:那个 helper 发的是 `no-store` 单值,这里要的
      // 是 `private, no-store` —— 多一个 private 是为了挡住任何共享缓存,
      // 这条流是带着用户 cookie 授权拿到的。
      'cache-control': 'private, no-store',
    });

    /*
     * 透传 content-length 让浏览器画得出下载进度条。只在上游没有
     * content-encoding 时透传:压缩过的响应里这个数是**压缩后**的长度,而
     * fetch 会自动解压,两者对不上会让下载在 99% 处报「文件已损坏」。
     */
    const length = upstream.headers.get('content-length');
    if (length && !upstream.headers.get('content-encoding')) {
      headers.set('content-length', length);
    }

    return new Response(upstream.body, { status: 200, headers });
  } catch (err) {
    console.error('[api/assets/:id/download] download failed', err);
    return errorJson('internal', 'asset download failed');
  }
}
