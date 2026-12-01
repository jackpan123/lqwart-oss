/**
 * 此前顶栏/导出面板/切换器各写各的十六进制,同一层意思散成 `#c8cbd0`、
 * `bg-white/[0.08]`、`#dceaf8/[0.08]` 三种写法(#dceaf8 与真值 #ddeaf8 还差
 * 一位)。集中一份,新面直接引,别再手抄。
 *
 *   --color-background-brand-solid: #fb23c2
 *   --color-background-neutral-soft: #ddeaf814        (rgba(221,234,248,.078))
 *   --color-background-neutral-soft-hover: #d3edf81c
 *   --color-background-neutral-soft-active: #d9edfe26
 *   --color-background-neutral-solid-high-contrast: #edeef0
 *   --color-border-neutral-divider: #d6e1ff1f
 *   --color-background-container-overlay-base: #1b1d1f
 *   --color-border-container-overlay-base: #d6e1ff1f
 *   --color-text-icon-neutral-primary: #fff
 *   --color-text-icon-neutral-high-contrast: #edeef0
 *   --color-text-icon-neutral-default: #b0b4ba
 *   --color-text-icon-neutral-secondary: #8b8d98
 *   --color-text-icon-disable-default: #d9edff5c
 *   --color-text-icon-brand-secondary-default-2: #16d866
 *   --color-background-brand-secondary-solid: #16d866
 */

export const DIRECTOR_TOKENS = {
  brandSolid: '#fb23c2',
  neutralSoft: '#ddeaf814',
  neutralSoftHover: '#d3edf81c',
  neutralSoftActive: '#d9edfe26',
  neutralSolidHighContrast: '#edeef0',
  divider: '#d6e1ff1f',
  overlayBase: '#1b1d1f',
  overlayBorder: '#d6e1ff1f',
  textPrimary: '#ffffff',
  textHighContrast: '#edeef0',
  textDefault: '#b0b4ba',
  textSecondary: '#8b8d98',
  textDisabled: '#d9edff5c',
  brandSecondary: '#16d866',
  /** 合成画布清屏色(Renderer.clear 的 fillStyle)。 */
  stageClear: '#0d0e10',
  /** 面板底(RAISED_SURFACE_BASE 的我方对位色)。 */
  panelBase: '#101112',
} as const;

/**
 * 悬停时才现,靠 exclusion 混合把底下的底色提亮一档 —— 直接叠白色半透明
 * 出不来这个味道(它在深底上是"发灰"而不是"发白")。
 **/
const RADIAL_STOPS =
  'rgba(105,110,119,0.9)_0%,rgba(79,83,89,0.675)_25%,rgba(53,55,60,0.45)_50%,rgba(26,28,30,0.225)_75%,transparent_100%';

export function radialHighlight(size: '48-130' | '50-120' | '50-130'): string {
  const [w, h] = size.split('-');
  return [
    "before:content-[''] before:absolute before:inset-0 before:rounded-[inherit] before:pointer-events-none",
    `before:bg-[radial-gradient(ellipse_${w}%_${h}%_at_50%_100%,${RADIAL_STOPS})]`,
    'before:mix-blend-exclusion before:opacity-0 hover:before:opacity-100',
  ].join(' ');
}

/**
 * 底色 + 自 25% 起的顶部渐变 + 1px 内高光。
 */
export const RAISED_SURFACE_BASE = 'bg-[#101112]';
export const RAISED_SURFACE_GRADIENT =
  'bg-gradient-to-b from-[rgba(214,225,255,0.04)] from-25% to-[rgba(214,225,255,0.08)]';
export const RAISED_SURFACE_OUTER_HIGHLIGHT =
  'shadow-[inset_0_1px_0_0_rgba(217,237,254,0.15)]';

/**
 * `value="Untitled"`,`Untitled Story` 在两份快照里都是 0 次)。
 */
export const DIRECTOR_UNTITLED = 'Untitled';
