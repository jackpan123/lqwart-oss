/**
 * 缩略图位的 Cloudflare 边缘变换。
 *
 * **7.7MB** 的原图。`media_asset_meta.thumb_r2_key` 这条链路的读面早就
 * 铺好了(asset-card 的 `item.thumbUrl ?? item.url`、四处 model 投影),
 * 但该列全仓 12 处命中**全是读,没有一处写入** —— 生成管线从不产缩略图,
 * 于是永远回落原图。叠加 next/image 的 `unoptimized`(那个分支把 srcSet
 * 与 sizes 双双丢弃),首屏十几张多兆像素原图一起解码,`decoding="async"`
 * 下浏览器先画空(露出卡片底色 #101112),解码完才补画 —— 表现就是
 * 「黑格子,任意一次交互后全好」。
 *
 * 这里不补生成管线(那要动 executor 落库事务,且存量几百张得回填),改走
 * 边缘变换:存量资产零回填、立即全部受益。
 *
 * ⚠️ 两条硬约束:
 *
 * 1. **只给缩略图位用**。原图消费方(分享页大图、详情大图、下载)一律不
 *    走这里。尤其是画布/CORS 消费方必须继续走 `corsSafeUrl(原图)`:变换
 *    URL 是另一个缓存键,拿它喂 canvas 会重踩 `Vary: Origin` 那个老坑
 *    (CF 不按 Origin 分键,先被无 Origin 的 <img> 访问过的副本没有 ACAO,
 *    画布随后 crossOrigin 请求命中它必挂 → 画布全黑)。
 * 2. **只对图片生效**。视频原件不能交给 next/image,否则会渲染成
 *    `<img src="…mp4">` 而整格空白(asset-card 头注点名的坑)。这里按扩展名
 *    白名单放行,视频/音频一律回 null,调用方据此保持原有回落。
 *
 * 开关默认关:变换需要 owner 在 Cloudflare 后台启用 Images/Transformations,
 * 未启用时 `/cdn-cgi/image/` 整条路径是 404 —— 无条件上线会让每个缩略图
 *
 * NEXT_PUBLIC_* 是构建期内联的,新增变量必须同步加进 package.json 的
 * `cf:build` 那一行,否则不报错、只是安静失效。
 */

/**
 * 网格缩略图档:最大格子约 236px CSS,覆盖 DPR2。
 *
 * LQW-208(2026-09-30)实测后**保留 640 + format=auto**:同图冷变换首字节
 * AVIF 中位约 1.4 s、WebP 约 1.0 s,命中后两者都落到 0.5 s 的网络底(与原图
 * 命中同一水平);480 对 640 首次耗时无可分辨差别。AVIF 比 WebP 小约四分之
 * 一,且现网 640/auto 的缓存已大量命中 —— 换宽度或格式等于换缓存键、存量
 * 缓存全部作废,换来的是冷缓存那一下不到半秒。工具页 LCP 的大头不在这里
 * (页面首字节与 /api/assets 各数秒,见 PR 测量表)。
 */
export const THUMB_WIDTH = 640;

/** 面板内的已选图预览档:渲染盒约 571px 宽,覆盖 DPR2。 */
export const PREVIEW_WIDTH = 1280;

/**
 * 上传槽毛玻璃底衬档(LQW-253):底图是 blur-2xl、opacity-40、scale-125 的
 * 衬底,细节全被模糊掉,128 宽的小图观感无差,字节却小一个量级。
 */
export const BLUR_BG_WIDTH = 128;

const TRANSFORM_ENABLED = process.env.NEXT_PUBLIC_MEDIA_TRANSFORM === '1';

/**
 * 可安全交给边缘变换的扩展名白名单。
 *
 * 用扩展名而不是 contentType:四个调用点里有两个(参考图反查、品牌库)的
 * SQL 投影根本没 select contentType,而 r2Key 的形状是内核定的
 * (`gen/{jobId}/a{attempt}/o{index}.{ext}`,见 platform/kernel/ids.ts),
 * 扩展名恒在且可靠。
 */
const IMAGE_EXT = /\.(png|jpe?g|webp|avif|gif)$/i;

/**
 * 缩略图位的变换 URL;不该变换时回 null(调用方据此回落原图)。
 *
 * `format=auto` 让 CF 按 Accept 头发 WebP/AVIF;`onerror=redirect` 在源图
 * 取不到或格式不受支持时重定向回原图,少一种裂图方式(但它兜不住「变换
 * 服务整个没启用」——那是 404,靠上面的开关兜)。
 */
export function mediaTransformUrl(
  url: string | null,
  width: number = THUMB_WIDTH
): string | null {
  if (!TRANSFORM_ENABLED || !url) return null;
  if (!IMAGE_EXT.test(stripQuery(url))) return null;
  try {
    const parsed = new URL(url);
    parsed.pathname = `/cdn-cgi/image/width=${width},format=auto,onerror=redirect${parsed.pathname}`;
    return parsed.toString();
  } catch {
    // 相对路径/畸形串:回 null 让调用方用原图,绝不拼出一个必然 404 的串。
    return null;
  }
}

/**
 * 媒体域的 origin,给 `(app)` 布局发 `<link rel="preconnect">` 用(LQW-208)。
 *
 * 资产库网格要等「页面 JS → 会话 → /api/assets」整条链跑完才挂载,第一张卡
 * 的 `<img>` 出现时浏览器才开始对 media 域做 DNS + TCP + TLS。preconnect 让
 * 这段握手与前面的接口请求并行,首屏缩略图的请求直接复用热连接。
 *
 * 只回 origin(协议 + 主机 + 端口),不带路径;未配置 / 畸形串回 null,调用方
 * 据此不发提示 —— 发一个指向错误主机的 preconnect 只会白占一个连接槽。
 *
 * 注意:网格 `<img>` 不带 crossOrigin(no-cors 连接池),所以 preconnect 也
 * **不带** crossorigin;带了会预热到 CORS 那个池,缩略图用不上。
 */
export function mediaOrigin(
  base: string | undefined = process.env.NEXT_PUBLIC_MEDIA_BASE_URL
): string | null {
  if (!base) return null;
  try {
    const parsed = new URL(base);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

function stripQuery(url: string): string {
  const cut = url.indexOf('?');
  return cut === -1 ? url : url.slice(0, cut);
}
