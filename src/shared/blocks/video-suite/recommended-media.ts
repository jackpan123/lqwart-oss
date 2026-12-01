import { showcaseMediaUrl } from '@/shared/lib/demo-media';
/**
 * 的原件(2026-08-22 首采,2026-08-25 补 Wan 3.0,2026-09-09 补三张海报与
 * MiniMax H3 Max),按 docs/development.md 展示性资源方针**转存到我们自己的 R2**
 *
 * loop muted playsinline preload="metadata">`,静止态露 poster、hover 才 play、
 * 离开即 pause;没有 poster 的 `<video preload="auto">` 在首帧解码前是一块黑,
 * 这就是 2026-09-08 生产上前两张卡空白的原因。
 *
 * 当前推荐三卡由 video-decor 的 recommended 位决定(seedance-2.5 /
 * seedance-2.0 / minimax-h3-max);minimax-h3 与 wan-3.0 的素材条目与 R2 对象
 */
const PREFIX = 'suite/video/models/2026-08-23';
const POSTER_PREFIX = 'suite/video/models/2026-09-09';

export const VIDEO_RECOMMENDED_MEDIA = {
  'seedance-2.5': {
    src: showcaseMediaUrl(`${PREFIX}/seedance-2-5.mp4`) ?? '',
    r2Key: `${PREFIX}/seedance-2-5.mp4`,
    mediaType: 'video',
    contentType: 'video/mp4',
    sha256: 'f3cd35e19013d5cb5394f7be7732283c6b4f5cbaa78be594966426c00ba0d3bb',
    poster: showcaseMediaUrl(`${POSTER_PREFIX}/seedance-2-5.webp`) ?? '',
    posterR2Key: `${POSTER_PREFIX}/seedance-2-5.webp`,
    posterSha256:
      '884f4c76b5bf8767147d311e6258516373a5d5bb7a8c20b055754e6147fb6c80',
  },
  'seedance-2.0': {
    src: showcaseMediaUrl(`${PREFIX}/seedance-2.mp4`) ?? '',
    r2Key: `${PREFIX}/seedance-2.mp4`,
    mediaType: 'video',
    contentType: 'video/mp4',
    sha256: '7ee71cc380436c003956667d9c588bdb1d4a05a351b077f0bba6df138c8e2784',
    poster: showcaseMediaUrl(`${POSTER_PREFIX}/seedance-2.webp`) ?? '',
    posterR2Key: `${POSTER_PREFIX}/seedance-2.webp`,
    posterSha256:
      '50a7e9a4114b64ed84a9a37eeb20e43c0803a14289f8bf5d2cde619aadf2751a',
  },
  // 2026-09-09 按新键再存一份,海报是 H3 Max 自己的。
  'minimax-h3-max': {
    src: showcaseMediaUrl(`${POSTER_PREFIX}/minimax-h3-max.mp4`) ?? '',
    r2Key: `${POSTER_PREFIX}/minimax-h3-max.mp4`,
    mediaType: 'video',
    contentType: 'video/mp4',
    sha256: '48b4ba03e060b7ca8f3ece90a844817136c28d6f219dbf1a648e3edbd767bd04',
    poster: showcaseMediaUrl(`${POSTER_PREFIX}/minimax-h3-max.webp`) ?? '',
    posterR2Key: `${POSTER_PREFIX}/minimax-h3-max.webp`,
    posterSha256:
      'c18aba0d6406b1cb97b69e53cc026e2a98e3a1b67de3920bd7894920fa45f564',
  },
  'minimax-h3': {
    src: showcaseMediaUrl(`${PREFIX}/minimax-h3.mp4`) ?? '',
    r2Key: `${PREFIX}/minimax-h3.mp4`,
    mediaType: 'video',
    contentType: 'video/mp4',
    sha256: '48b4ba03e060b7ca8f3ece90a844817136c28d6f219dbf1a648e3edbd767bd04',
  },
  'wan-3.0': {
    src: showcaseMediaUrl(`suite/video/models/2026-08-25/wan3-0.webp`) ?? '',
    r2Key: 'suite/video/models/2026-08-25/wan3-0.webp',
    mediaType: 'image',
    contentType: 'image/webp',
    sha256: '1813fe9caacfc8844cabba5a1bfa0d39d9dbe3391032882dcdb68d056d2b82e2',
  },
} as const;

export type VideoRecommendedModelId = keyof typeof VIDEO_RECOMMENDED_MEDIA;
