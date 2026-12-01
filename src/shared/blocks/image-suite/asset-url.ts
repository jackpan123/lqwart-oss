/**
 * Asset key → public URL.
 *
 * The kernel reports `media_asset.r2Key` values (e.g. `gen/{jobId}/a{attempt}/o{index}.png`,
 * see platform/kernel/ids.ts), not URLs. The media bucket is served publicly from
 * NEXT_PUBLIC_MEDIA_BASE_URL, so a URL is a plain concatenation.
 *
 * Without that setting this returns null instead of a broken URL, and callers
 * render their placeholder state.
 */
import { isShowcaseKey, showcaseMediaUrl } from '@/shared/lib/demo-media';
import { MEDIA_ORIGIN } from '@/shared/lib/media-origin';

const BASE = (process.env.NEXT_PUBLIC_MEDIA_BASE_URL ?? '').replace(/\/$/, '');

/**
 * 参考区 / 灯箱按 URL 扩展名认媒体类型:
 * 分类编号),我们这边同一份 refs 列表里混放,靠扩展名分拣 —— 与收集端
 * (video-form-panel 的 sourceImages / sourceVideoRefs)同源。
 */
export const VIDEO_URL_RE = /\.(mp4|mov|webm|m4v)(\?|#|$)/i;
export const AUDIO_URL_RE = /\.(mp3|wav|m4a|aac|flac|ogg|weba|oga)(\?|#|$)/i;
export type ReferenceMediaKind = 'image' | 'video' | 'audio';
export function referenceMediaKind(url: string): ReferenceMediaKind {
  if (VIDEO_URL_RE.test(url)) return 'video';
  if (AUDIO_URL_RE.test(url)) return 'audio';
  return 'image';
}

export function assetUrl(r2Key: string): string | null {
  if (!r2Key) return null;
  const key = r2Key.replace(/^\//, '');
  // Bundled showcase slots (presets, demo art) are not user media: they resolve
  // to the deployment's demo media, or to placeholders when none is configured.
  if (isShowcaseKey(key)) return showcaseMediaUrl(key);
  if (!BASE) return null;
  return `${BASE}/${key}`;
}

export const mediaBaseConfigured = Boolean(BASE);

/**
 * CORS 消费方(画布位图加载、跨域 fetch 下载/存库)专用的 URL 变体。
 *
 * 媒体域 走 Cloudflare 边缘缓存,而 CF 不按 `Vary: Origin` 分键:
 * 同一 URL 先被普通 <img>(不带 Origin)访问过,边缘副本就没有
 * `access-control-allow-origin` 头,随后画布的 crossOrigin 请求命中它必挂
 * (2026-08-11 实锤:`cf-cache-status: HIT` 且无 ACAO → 画布进降级态)。
 *
 * 解法 = 给 CORS 消费方一个独立查询参数,即独立缓存键:该键的首次请求
 * 必带 Origin 回源,副本从此永远带 ACAO(桶规则 origins=*,对任意站点
 * 可复用),与展示用缓存互不污染,也天然绕开配置 CORS 之前的存量旧副本。
 */

export function corsSafeUrl(url: string): string {
  return url.includes('?') ? `${url}&lqcors=1` : `${url}?lqcors=1`;
}

/**
 * 视频首帧图 —— 走 Cloudflare Media Transformations 的 `mode=frame`。
 *
 * 视频资产没有缩略图(`thumb_r2_key` 至今无写入方),此前的做法是直接摆一个
 * `<video preload="metadata">` 当封面。2026-08-17 线上实测这条路是死的:
 * 资产库一屏 20 个卡 + History 弹层 22 个格子 = 40 多个 `<video>` 同时去拉
 * **整段** 1~12MB 的 mp4,全部卡在 `readyState=0`,屏幕上是一片黑格子。
 * (`#t=0.1` 也救不回来:那要求浏览器先 seek,而 seek 前它照样得把文件拉到。)
 *
 * 边缘变换一格只回一张几十 KB 的 jpeg,与图片缩略图那条路(#176/#177/#178,
 * 7.7MB → 80KB)是同一套设施、同一个账户级开关(Images → Transformations)。
 *
 * 源地址必须是**完整 URL**(变换端点按整串取源),所以不接受相对路径;
 * 非 media 域的地址原样返回 —— 变换端点只认自己账户下的源。
 *
 * ⚠️ `width` 必须夹进 [10, 2000] —— 见 FRAME_WIDTH_MIN/MAX 的注释。
 */
export function videoFrameUrl(url: string, width: number): string {
  if (!url.startsWith(MEDIA_ORIGIN)) return url;
  const safeWidth = clampFrameWidth(width);
  return `${MEDIA_ORIGIN}/cdn-cgi/media/mode=frame,time=0.1s,width=${safeWidth}/${url}`;
}

/**
 *   MEDIA_TRANSFORMATION_ERROR 9401: Missing or invalid transformation
 *   parameters: 'width' option must be a positive integer between 10 and 2000
 *
 * 越界不是降级、不是回落原件,是 **HTTP 400**;落到 `<img>` 上就是 onerror,
 * `VideoCoverImage` 随即收掉骨架 —— 屏幕上是一张纯色空卡。
 *
 * 调用方传的是「卡宽 × 2」(retina),而卡宽随视口走:1920 视口上 mixed-grid
 * 默认档的横版视频卡已经宽到 946px ⇒ `width=1892`,离天花板只剩 5%;换一台
 * 2560/3840 逻辑宽的显示器、或把缩放滑杆推到最大档(2 列),必然越过。
 * 表现就是「同一批资产,这台电脑好好的,换台电脑视频卡全白」——而图片缩略图
 * 不受影响,因为那条路(media-transform.ts)走的是**与视口无关的定宽 640**。
 *
 * 夹在这里而不是各调用点:值域是端点的契约,调用方只知道自己那格有多宽。
 * 夹到上限的画质损失可忽略 —— 源视频普遍 ≤1920 宽,CF 本来就按源宽封顶。
 */
const FRAME_WIDTH_MIN = 10;
const FRAME_WIDTH_MAX = 2000;

/** 同时收口小数:justified 装箱出来的卡宽是小数,`width=531.5` 一样是 9401。 */
function clampFrameWidth(width: number): number {
  if (!Number.isFinite(width)) return FRAME_WIDTH_MAX;
  return Math.min(FRAME_WIDTH_MAX, Math.max(FRAME_WIDTH_MIN, Math.round(width)));
}
