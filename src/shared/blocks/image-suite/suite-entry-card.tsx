'use client';

import type { ReactNode } from 'react';

import { Link } from '@/core/i18n/navigation';

/**
 * 现役调用方:
 * - /suite/audio  —— Create Voice ⊕ / Voice Library ›(面板 527 宽时各 245×110)
 * - /suite/character —— Create Character ⊕ / Browse Library ›(面板 400 宽时各 180×110)
 *
 * 两处用的是同一个组件:外壳类串、150°/340° 两道高光的色标位置、按下那层都一样,
 * 别再分叉出第二份。
 *
 * 两种触发都支持:给 `href` 就渲染 `<Link>`(URL 可分享、可中键新开),
 * 不给就渲染 `<button onClick>`。别把 Voice Library 硬写成一条路由 —— 它压根不
 * 改地址。
 *
 * ## 与工具卡同构、但角度不同
 *
 * 同样是「三层渐变细边 + 不透明 #1a1a1a 内遮罩」的四层叠放,但两道高光的角度
 * 不同:卡尺寸不同,同一角度扫出来的高光落点也不同,别直接复制工具卡那份。
 */

const EDGE_IDLE =
  'linear-gradient(0deg, rgba(214, 225, 255, 0.02), rgba(214, 225, 255, 0.02)), ' +
  'linear-gradient(150deg, rgba(211, 237, 248, 0.11) 0%, rgba(255, 255, 255, 0.1) 12.5%, rgba(255, 255, 255, 0) 24.09%), ' +
  'linear-gradient(340deg, rgba(211, 237, 248, 0.11) 0%, rgba(255, 255, 255, 0.1) 12.5%, rgba(255, 255, 255, 0) 21.46%)';

/** hover 态细边:同角度、同色标,高光换品牌粉。 */
const EDGE_HOVER =
  'linear-gradient(0deg, rgba(214, 225, 255, 0.02), rgba(214, 225, 255, 0.02)), ' +
  'linear-gradient(150deg, rgb(251, 35, 194) 0%, rgba(251, 35, 194, 0.3) 12.5%, rgba(251, 35, 194, 0) 24.09%), ' +
  'linear-gradient(340deg, rgb(251, 35, 194) 0%, rgba(251, 35, 194, 0.3) 12.5%, rgba(251, 35, 194, 0) 21.46%)';

/**
 * 三重 **inset** 阴影叠一层 10% 粉底:上方 -8px 24px 的大晕 + 顶部 2px 6px 的
 * 亮边 + 底部 -4px 8px 的收口。少任何一条都不是那个「按下去凹进去」的观感。
 *
 * ⚠️ 这层只有 `opacity-0 group-active:opacity-100` —— 松手即灭。曾经把它接到
 * `active`(My Voice 面板开着)上当「当前面板」指示,结果面板一开这张卡就常亮
 * 当前面板由右侧内容本身表达。别再接回去。
 */
const ACTIVE_GLOW_SHADOW =
  'inset 0 -8px 24px 0 rgba(251, 35, 194, 0.45), ' +
  'inset 0 2px 6px 0 rgba(251, 35, 194, 0.4), ' +
  'inset 0 -4px 8px 0 rgba(251, 35, 194, 0.6)';

export type SuiteEntryCardProps = {
  label: string;
  /**
   * 中部图标槽。Create Voice 是 40×40 的 SVG,Voice Library 是 96×40 的图片;
   * 缺素材时不传 —— 槽留空,**不拼 URL 不猜文件名**。
   */
  icon?: ReactNode;
  /** 文字尾随的 16px 图标(⊕ / ›)。 */
  trailingIcon?: ReactNode;
  /**
   * 给了就渲染 `<Link>`(Create Voice 走这条:URL 带 query,可分享)。
   *
   * query,只是首屏那颗按钮懒得写进地址栏。用 `<Link>` 是等价且更强的形态
   * (可深链、刷新保留、Back 关窗、中键新开),**不要翻案改回 button**。
   */
  href?: string;
  /** 没给 href 时的点击处理(Voice Library 走这条:纯 toggle,不改地址)。 */
  onClick?: () => void;
  /**
   * 选中态,只做**语义**:渲染成 `aria-pressed`,让读屏能说出 My Voice 面板
   * 此刻是开是关。**不驱动任何视觉** —— 粉色发光层是纯 `group-active`,见
   * ACTIVE_GLOW_SHADOW 上面那段。
   */
  active?: boolean;
  /** 支持按下发光(Voice Library / Browse Library 有,Create * 是 active:opacity 压暗)。 */
  pressGlow?: boolean;
  /** e2e / 单测选择器。不给就不落 attribute。 */
  testId?: string;
};

export function SuiteEntryCard({
  label,
  icon,
  trailingIcon,
  href,
  onClick,
  active = false,
  pressGlow = false,
  testId,
}: SuiteEntryCardProps) {
  /*
   * `transition-opacity` 必须和 `active:opacity-[0.82]` 绑成一对、一起挂一起摘:
   * - Create Voice 的外壳是 `… cursor-pointer active:opacity-82 transition-opacity`
   *   —— 按下整卡压暗,所以要过渡。
   * - Voice Library 的外壳到 `cursor-pointer` 就结束了(:49),**两个都没有**:
   *   它的按下反馈走粉色发光层,外壳自身 opacity 从头到尾不动。
   * 单挂一个 `transition-opacity` 而没有任何东西改外壳 opacity,是条永不触发的死
   * 类;照规格摘掉,免得下一轮读代码的人以为这张卡也会整体淡出。
   */
  const shell =
    'group relative flex h-[110px] flex-1 cursor-pointer flex-col items-center justify-center gap-3 overflow-hidden rounded-xl px-2.5 pt-6 pb-[22px] text-center' +
    (pressGlow ? '' : ' transition-opacity active:opacity-[0.82]');

  /*
   * 有发光层的那张(Voice Library)按下时要把两层描边一起收掉,不然粉光会叠在
   * 高光上糊成一片。
   *
   * ⚠️ 这个条件类必须**单独成一个变量**、用 `${...} ` 拼在类串前面:写成
   * `` `... group-hover:opacity-0${cond ? ' x' : ''}` `` 会被 prettier 的
   * tailwind 插件把插值分支里的前导空格吃掉,拼出 `opacity-0group-active:...`
   * 这种粘连类名 —— 编译不报错、样式静默失效,是最难查的一类。
   */
  const pressFade = pressGlow ? 'group-active:opacity-0' : '';

  /*
   * 静态描边层的**过渡**也跟着 pressGlow 走,别写死:
   * - Create Voice 那张的 idle 层是光秃秃的
   *   `absolute inset-0 pointer-events-none group-hover:opacity-0`
   *   —— 没有 transition,hover 时白高光**硬切**掉。
   * - 只有 Voice Library 那张的 idle 层带 `transition-opacity duration-200`
   *   (:51),因为它还要跟 group-active 的粉光做交接,硬切会闪。
   * 两张卡的 hover 描边层则都有过渡(:34 / :53),所以那层直接写死。
   */
  const idleEdgeFade = pressGlow ? 'transition-opacity duration-200' : '';

  const body = (
    <>
      <div
        aria-hidden
        className={`${pressFade} ${idleEdgeFade} pointer-events-none absolute inset-0 rounded-[16px] group-hover:opacity-0`}
        style={{ backgroundImage: EDGE_IDLE }}
      />
      <div
        aria-hidden
        className={`${pressFade} pointer-events-none absolute inset-0 rounded-[16px] opacity-0 transition-opacity duration-200 group-hover:opacity-100`}
        style={{ backgroundImage: EDGE_HOVER }}
      />
      {/* 内遮罩:每边内缩 1.5px、radius 14.5px(实测 245×110 的卡遮罩 242×107)。 */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-[1.5px] rounded-[14.5px] bg-[#1a1a1a]"
      />
      {pressGlow ? (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 rounded-xl bg-[rgba(251,35,194,0.1)] opacity-0 transition-opacity duration-200 group-active:opacity-100"
          style={{ boxShadow: ACTIVE_GLOW_SHADOW }}
        />
      ) : null}

      {/* 图标槽:h-9 = 36,里面装 40px 的东西,上下各溢出 2px —— 实测如此。 */}
      <div className="relative flex h-9 items-center justify-center text-white transition-colors group-hover:text-[#fb23c2]">
        <div className="transition-opacity duration-200">{icon}</div>
      </div>

      <p className="font-display relative flex gap-[3px] text-center text-[13px] leading-4 font-medium text-white transition-colors group-hover:text-[#fb23c2]">
        {label}
        {trailingIcon}
      </p>
    </>
  );

  if (href) {
    return (
      <Link href={href} data-testid={testId} className={shell}>
        {body}
      </Link>
    );
  }

  return (
    // 这张是纯 toggle:`aria-pressed` 才是它的真语义(不是链接,也不是 tab)。
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      data-testid={testId}
      className={`${shell} !border-0 !bg-transparent`}
    >
      {body}
    </button>
  );
}
