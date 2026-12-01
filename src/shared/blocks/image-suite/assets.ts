// /suite/image 汇总页九宫格的缩略图,按 **tool slug** 键。
//
// 这一层存在的意义是切断对 `home/assets.ts` 里 `SUITE_IMAGES` 的依赖 ——
// 那是 /home 营销页 suite-grid 的 17 个槽位(横跨视频/图像/音频),是**另一个
// 界面的素材**。九个 image 工具里只有五个能对上同名槽位,其余靠别名硬凑
// (image-variations 借 edit-image、expand-image 借 multi-view、face-swap 借
// smart-shot),于是九张里有四张贴错图、两组卡片共用同一张。
//
// 这里刻意逐条写死而不是拿 slug 拼字符串:映射错位正是上一版的病根,写开了
// `pnpm home-assets:stage -- --catalog app-home` + `home-assets:upload` 搬运。
import { appHomeAsset } from '@/shared/blocks/home/assets';

export const SUITE_CARD_IMAGES: Record<string, string> = {
  'create-image': appHomeAsset('suite/create-image.webp'),
  'image-variations': appHomeAsset('suite/image-variations.webp'),
  'edit-image': appHomeAsset('suite/edit-image.webp'),
  'expand-image': appHomeAsset('suite/expand-image.webp'),
  'image-upscale': appHomeAsset('suite/image-upscale.webp'),
  'change-image-background': appHomeAsset('suite/change-image-background.webp'),
  'multi-view': appHomeAsset('suite/multi-view.webp'),
  'camera-angle-control': appHomeAsset('suite/camera-angle-control.webp'),
  'face-swap': appHomeAsset('suite/face-swap.webp'),
};

export const suiteCardThumb = (slug: string): string | null =>
  SUITE_CARD_IMAGES[slug] ?? null;

/**
 * 工具面空态投放区的**专用演示图**(与九宫格缩略图是两批素材,别互借 ——
 * 展示性资源方针转存自有 R2(2026-09-01,wrangler r2 object put),不热链
 * 暗的延伸区各一枚指向外侧的白箭头,一眼读作「把画幅往左右撑开」。
 */
export const SUITE_DROPZONE_IMAGES: Record<string, string> = {
  'expand-image': appHomeAsset('suite/expand-image-dropzone.webp'),
};

/**
 * camera-angle 是白立方体侧面贴真人照片(240×240 渲染 64),change-background
 * 主槽是三张真人照片斜叠(254×120 渲染 112×56)、参考槽是一张绿丘陵风景照
 * (88×88 渲染 44)。此前这三位是自绘 SVG —— 「媒体占位」老纪律的遗留,
 * 已被 2026-08-19 展示性资源方针替代。
 */
export const UPLOAD_ART_IMAGES = {
  /** camera-angle-control 空态:白立方体 + 真人照片面。 */
  cube: appHomeAsset('suite/camera-angle-control-dropzone.webp'),
  /** change-background 主槽空态:三张照片斜叠。 */
  photos: appHomeAsset('suite/change-image-background-dropzone.webp'),
  /** change-background 参考槽空态:风景照。 */
  landscape: appHomeAsset('suite/change-image-background-reference.webp'),
} as const;

/**
 * previewVideoUrl 原件,2026-09-01 转存 suite/tips/)。缺键返回 null,
 * 浮层退回静帧 —— 不拼 URL 不猜文件名(#102 教训)。
 */
export const SUITE_TIP_VIDEOS: Record<string, string> = {
  'multi-view': appHomeAsset('suite/tips/multi-view.mp4'),
  'camera-angle-control': appHomeAsset('suite/tips/camera-angle-control.mp4'),
  'face-swap': appHomeAsset('suite/tips/face-swap.mp4'),
};

export const suiteTipVideo = (slug: string): string | null =>
  SUITE_TIP_VIDEOS[slug] ?? null;

/**
 * UI 贴图**(粉紫调统一),不是九宫格那批真实照片(console-ui-diff P2#13)。
 */
export const MODE_TAB_IMAGES: Record<string, string> = {
  'create-image': appHomeAsset('mode-tabs/create-image.webp'),
  'image-variations': appHomeAsset('mode-tabs/image-variations.webp'),
  // face-swap 的 Swap Face / Swap Head 两张(2026-08-16 镜像)。键按 **tab
  // value** 而不是 tool slug —— 这一对住在同一个工具面里,没有各自的 slug。
  'swap-face': appHomeAsset('mode-tabs/swap-face.webp'),
  'swap-head': appHomeAsset('mode-tabs/swap-head.webp'),
};

export const modeTabThumb = (slug: string): string | null =>
  MODE_TAB_IMAGES[slug] ?? null;

/**
 * 渐变块;「Characters & Worlds」那格此前是一颗没有任何图形的空粉圆)。
 * 2026-09-01),与 mode-tabs/ 同一通道,不热链外站。
 */
export const REFERENCE_SOURCE_TILES = {
  /** 粉色玻璃质感 3D 双层卡片 + 图片符号(`Images` / `From references`)。 */
  images: appHomeAsset('source-tiles/images.webp'),
  /** 粉色 3D 玻璃球 + 笑脸(`Characters & Worlds`)。 */
  entities: appHomeAsset('source-tiles/characters-worlds.webp'),
  /** gpt 面 `From Brand Kit` 的 3D 徽章。 */
  brandKit: appHomeAsset('source-tiles/brand-kit.webp'),
} as const;
