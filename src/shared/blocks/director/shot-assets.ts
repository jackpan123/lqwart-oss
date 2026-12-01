import { showcaseMediaUrl } from '@/shared/lib/demo-media';

/**
 *   BASE     = 面板底色
 *   GRADIENT = 自上而下的 rgba(214,225,255,0.04)→0.08 微光
 *   HIGHLIGHT= 顶边 1px 内高光(外层用 0.15,嵌套层用 0.08)
 * (同为 bg-* 组),所以这里只留渐变 + 内高光,底色吃页面的 #08090A。
 */

const showcase = (file: string) => showcaseMediaUrl(`suite/presets/director/v1/editor/${file}`) ?? '';

export const EMPTY_SHOT_BACKGROUNDS: Record<string, string> = {
  '16:9': showcase('empty-shot-16x9.webp'),
  '9:16': showcase('empty-shot-9x16.webp'),
  '1:1': showcase('empty-shot-1x1.webp'),
};

export function emptyShotBackgroundUrl(aspectRatio: string | null): string {
  return (
    EMPTY_SHOT_BACKGROUNDS[aspectRatio ?? '16:9'] ??
    EMPTY_SHOT_BACKGROUNDS['16:9']
  );
}

/** Shot 视图空镜画布(Empty Shot 卡)的铺底与 72px 贴图。 */
export const EMPTY_SHOT_STAGE_BG = showcase('stage-empty-shot-bg.webp');
export const EMPTY_SHOT_STAGE_ICON = showcase('stage-empty-shot-icon.webp');
/** 零镜头空态(Start your first shot)的 70px 贴图。 */
export const FIRST_SHOT_ICON = showcase('stage-first-shot-icon.webp');

export const TOOL_ICON_RECREATE = showcase('tool-recreate.webp');
export const TOOL_ICON_GENERATE = showcase('tool-generate.webp');
export const TOOL_ICON_UPLOAD = showcase('tool-upload.webp');
export const TOOL_ICON_VIDEO = showcase('tool-video.webp');
export const TOOL_ICON_IMAGE = showcase('tool-image.webp');

/** 外层抬升面(画布列):渐变 + 0.15 内高光。 */
export const RAISED_SURFACE_OUTER =
  'bg-gradient-to-b from-[rgba(214,225,255,0.04)] from-25% to-[rgba(214,225,255,0.08)] shadow-[inset_0_1px_0_0_rgba(217,237,254,0.15)]';

/** 嵌套抬升面(场景行 / 镜头条的场景组):渐变 + 0.08 内高光。 */
export const RAISED_SURFACE_NESTED =
  'bg-gradient-to-b from-[rgba(214,225,255,0.04)] from-25% to-[rgba(214,225,255,0.08)] shadow-[inset_0_1px_0_0_rgba(221,234,248,0.08)]';

/**
 * 共用):软底 + 顶边内高光 + hover 才亮的径向渐变(mix-blend-exclusion)。
 */
export const GLASS_BUTTON =
  'relative inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap outline-none ' +
  'bg-white/[0.06] text-white transition-colors duration-150 hover:bg-white/[0.1] active:bg-white/[0.14] ' +
  'shadow-[inset_0_1px_0_0_rgba(221,234,248,0.08)] ' +
  "before:content-[''] before:absolute before:inset-0 before:rounded-[inherit] before:pointer-events-none " +
  'before:bg-[radial-gradient(ellipse_48%_130%_at_50%_100%,rgba(105,110,119,0.9)_0%,rgba(79,83,89,0.675)_25%,rgba(53,55,60,0.45)_50%,rgba(26,28,30,0.225)_75%,transparent_100%)] ' +
  'before:mix-blend-exclusion before:opacity-0 before:transition-opacity before:duration-150 hover:before:opacity-100 active:before:opacity-100 ' +
  'disabled:cursor-not-allowed disabled:opacity-40 disabled:before:opacity-0';

export const TOOL_TILE_GLOW_SVG =
  "url(\"data:image/svg+xml,<svg viewBox='0 0 112 66' xmlns='http://www.w3.org/2000/svg' preserveAspectRatio='none'><rect x='0' y='0' height='100%25' width='100%25' fill='url(%23grad)' opacity='1'/><defs><radialGradient id='grad' gradientUnits='userSpaceOnUse' cx='0' cy='0' r='10' gradientTransform='matrix(9.1296e-15 4.2 -8.2909 -3.496e-9 55.537 66)'><stop stop-color='rgba(105,110,119,1)' offset='0'/><stop stop-color='rgba(105,110,119,0.75)' offset='0.25'/><stop stop-color='rgba(105,110,119,0.5)' offset='0.5'/><stop stop-color='rgba(105,110,119,0.25)' offset='0.75'/><stop stop-color='rgba(0,0,0,0)' offset='1'/></radialGradient></defs></svg>\")";

export const BRAND = '#fb23c2';
