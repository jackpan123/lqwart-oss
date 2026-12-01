/**
 * 取帧 URL 的**值域闸**。
 *
 * 2026-08-31 生产故障:owner 换一台屏更宽的电脑打开 /suite/animate-video,右栏
 * 资产目录里的视频卡整片空白(图片卡正常,点开视频又能正常播放)。根因不在那几个
 * 视频,而在这个 helper 的入参:调用方传的是「卡宽 × 2」(retina),而 Cloudflare
 * Media Transformations 的 `width` **只收 10–2000**,越界直接 400:
 *
 *   MEDIA_TRANSFORMATION_ERROR 9401: … 'width' option must be a positive integer
 *   between 10 and 2000
 *
 * 400 落到 `<img>` 上就是 onerror,`VideoCoverImage` 随即收掉骨架 —— 一张纯色空卡。
 * 图片缩略图不受影响是因为它走 `mediaTransformUrl` 的**定宽 640**,与视口无关;
 * 只有视频封面的宽度随卡片宽走,于是「同一批资产,换台电脑就裂」。
 *
 * 1920 视口实测:mixed-grid 默认档的视频卡已经宽到 946px ⇒ `width=1892`,离 2000
 * 只剩 5%。所以这不是极端配置才碰得到的边,是**日常宽屏必然越过**的边。
 *
 * 值域是端点的契约,不是调用方该知道的事(调用方只知道自己那格有多宽),所以夹在
 * 这里 —— 加一个新的取帧调用点不必再想起 CF 的限值。
 */
import { describe, expect, it } from 'vitest';

import { videoFrameUrl } from '@/shared/blocks/image-suite/asset-url';

const VIDEO = 'https://media.example.com/gen/job-1/a1/o0.mp4';

/** CF Media Transformations 的 `width` 值域(2026-08-31 生产实测的报错原文)。 */
const CF_MIN = 10;
const CF_MAX = 2000;

function widthOf(url: string): number {
  const matched = url.match(/width=(\d+)/);
  expect(matched).not.toBeNull();
  return Number(matched?.[1]);
}

describe('videoFrameUrl width clamp', () => {
  it('keeps in-range widths verbatim', () => {
    expect(widthOf(videoFrameUrl(VIDEO, 640))).toBe(640);
    expect(widthOf(videoFrameUrl(VIDEO, CF_MAX))).toBe(CF_MAX);
    expect(widthOf(videoFrameUrl(VIDEO, CF_MIN))).toBe(CF_MIN);
  });

  it('clamps past the endpoint ceiling instead of emitting a 400 URL', () => {
    // 2001 是实测的第一个坏值:2000 能出图,2001 起 <img> 直接 onerror。
    expect(widthOf(videoFrameUrl(VIDEO, 2001))).toBe(CF_MAX);
    // 1362×2:3840 逻辑宽的显示器上默认档卡片算出来的宽度。
    expect(widthOf(videoFrameUrl(VIDEO, 2724))).toBe(CF_MAX);
    // 最大缩放档(2 列)在同样的屏上能到这个量级。
    expect(widthOf(videoFrameUrl(VIDEO, 3702))).toBe(CF_MAX);
  });

  it('clamps below the endpoint floor', () => {
    // 卡片小到个位数像素只在布局塌掉时出现,但 0/负数同样是 400,一并收口。
    expect(widthOf(videoFrameUrl(VIDEO, 4))).toBe(CF_MIN);
    expect(widthOf(videoFrameUrl(VIDEO, 0))).toBe(CF_MIN);
  });

  it('emits an integer width even for fractional card widths', () => {
    // justified 装箱出来的卡宽是小数,`width=531.5` 同样是 9401 参数错误。
    const url = videoFrameUrl(VIDEO, 531.5);
    expect(url).toContain('width=532');
    // 逗号/斜杠之前不许出现小数点 —— 域名与 `time=0.1s` 本来就带点号,
    // 所以只能盯住 width 那一段。
    expect(url).toMatch(/width=\d+\//);
  });

  it('still passes non-media origins through untouched', () => {
    const foreign = 'https://cdn.example.com/clip.mp4';
    expect(videoFrameUrl(foreign, 9999)).toBe(foreign);
  });
});
