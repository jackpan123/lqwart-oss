'use client';

import { cn } from '@/shared/lib/utils';

/**
 * 工具条最左那根缩放滑杆(testid: `asset-lib-zoom`)。
 *
 * ## 它是真控件,不是装饰
 *
 * 露出一个月份分组**;lqwart 现版把这根杆标了 `aria-hidden="true"` 当纯装饰,
 * 是错的。所以这里落的是一个受控数值控件:它吐出的是「第几档」,装配层拿它去换
 * `asset-grid` 的 `columns`(`VARIANT.zoomSteps`,2026-08-20 起值 = 目标列数:
 * panel `[10,8,6,4,2]`、page `[12,10,8,6,4]`,默认都停在 index 3)。
 *
 * ## 为什么是「档位」而不是连续像素
 *
 * justified 装箱是按目标行高重排整屏,连续值意味着拖动过程中每一帧都要重排一次
 * (`Size 4 of 5`),连续像素只能念一个用户根本不关心的 176。
 *
 * ## 为什么是原生 `input[type=range]` 垫在一层自绘视觉底下
 *
 * 拖拽、点轨道跳位、触摸、左右/上下箭头、Home/End、`role="slider"` —— 全是原生
 * 白送的,自绘一个 `div[role=slider]` 得把这些逐条手写一遍,而其中任何一条漏了都
 * 是「看起来像滑块、用起来不是」。但原生 UA 皮肤在三家浏览器里长得都不一样,而
 * `image-suite-spec.md §二`)。于是:input 铺在上层负责**全部交互**、`opacity-0`
 * 隐形,下层三个 span 只负责画,`pointer-events-none` + `aria-hidden`,不进
 * 可访问性树也不抢事件。焦点环靠 `peer-focus-visible` 转印到画出来的把手上,所以
 * input 必须是 DOM 里的第一个兄弟(CSS 的 `~` 只能往后找)。
 *
 * `appearance-none` 与 `::-webkit-slider-thumb` / `::-moz-range-thumb` 的 14px
 * 尺寸也不是美化:**原生把手的行程 = 内容宽 - 把手宽**,把手多宽,拖动时指针落点
 * 与我们画的把手就差多少。把它钉成 14px,行程才与下面 `thumbCenter` 的算法逐像素
 * 相等 —— 隐形归隐形,几何必须是同一套。轨道宽改成 56/112 两档之后这条仍然成立:
 * `thumbCenter` 是同一条式子的恒等改写(见下),两档下都还是原生行程本身。
 *
 * ## 不在这里读写 localStorage
 *
 * 档位要持久化(方案 §3.2),但那属于 `AssetLibrary` 的视图态:它按 variant 分
 * `zoomKey`,而且必须在 `useEffect` 里读(渲染期读会 hydration 不匹配)。本组件保
 * 持纯受控,一个 effect 都没有。
 */

/**
 * 把手直径(px),同时是把手行程的算式输入。
 *
 * 编译期不知道当前是哪一档。所以宽度只活在 class 串里,由 CSS 说了算;JS 这边只留
 * 与宽度无关的把手尺寸,位置改用百分比表达(见 `thumbCenter`)。
 */
const THUMB_SIZE = 14;

export interface AssetZoomSliderProps {
  /** 当前档位下标。越界会被夹回,不会画到轨道外面去。 */
  value: number;
  /** 各档的目标列数,只用来算档数与播报;本组件不关心具体数值。 */
  steps: readonly number[];
  onChange: (index: number) => void;
  /** 可访问名。默认这句就是它实际干的事。 */
  label?: string;
  className?: string;
}

export function AssetZoomSlider({
  value,
  steps,
  onChange,
  label = 'Thumbnail size',
  className,
}: AssetZoomSliderProps) {
  const maxIndex = Math.max(0, steps.length - 1);
  const index = Math.min(Math.max(Math.round(value), 0), maxIndex);
  // 只有一档时把手停在最右:那是「没得调」,不是「调到了最小」。
  const ratio = maxIndex === 0 ? 1 : index / maxIndex;
  /*
   * 把手中心 = 半个把手 + 行程 × 比例(行程 = 轨道宽 - 把手宽)。轨道宽现在是响应式
   * 两档、JS 拿不到,于是把同一条式子恒等改写成 CSS 自己能算的形式:
   *
   *   center = THUMB/2 + ratio×(W - THUMB) = ratio×W + THUMB×(0.5 - ratio)
   *
   * 百分比那项交给 CSS 去乘「当前」轨道宽,px 那项是与宽度无关的常数偏移 —— 56 / 112
   * 两档下都成立,不需要测量、不需要 effect。边界也正好:ratio=0 时中心落在 +7px、配上
   * `-translate-x-1/2` 后左沿贴 0,ratio=1 时落在 100%-7px、右沿贴满,首尾档都不越出轨道。
   *
   * 正负号显式拼进串里,是为了不生成 `calc(100% + -7px)` —— 那写法虽合法,但没必要拿
   * 解析器的宽容度去赌。
   */
  const offset = THUMB_SIZE * (0.5 - ratio);
  const thumbCenter = `calc(${ratio * 100}% ${offset < 0 ? '-' : '+'} ${Math.abs(offset)}px)`;

  return (
    // 伸缩 —— 工具条挤压时若让它压扁,把手行程与画出来的轨道就对不上了。
    <span
      className={cn(
        'flex h-[32px] shrink-0 items-center justify-center rounded-[8px] px-[8px] py-[2px]',
        className,
      )}
    >
      {/*
       * 已占用 `@container/panel`,同名会让「最近的具名祖先是谁」变成一道谜题。
       */}
      <span className="relative block h-3.5 w-[56px] @md/assets:w-[112px]">
        <input
          type="range"
          data-testid="asset-lib-zoom"
          aria-label={label}
          /*
           * 原生 range 本来就把 min/max/value 映射成这三个 aria 值,这里显式再写
           * 一遍是按方案 §3.7 的要求钉死播报口径;`aria-valuetext` 才是用户真正
           * 听得懂的那句(否则读屏念的是一个光秃秃的 `3`)。
           */
          aria-valuemin={0}
          aria-valuemax={maxIndex}
          aria-valuenow={index}
          aria-valuetext={`Size ${index + 1} of ${maxIndex + 1}`}
          min={0}
          max={maxIndex}
          step={1}
          value={index}
          disabled={maxIndex === 0}
          onChange={(event) => onChange(Number(event.target.value))}
          className="peer absolute inset-0 m-0 w-full cursor-pointer appearance-none bg-transparent opacity-0 [&::-moz-range-thumb]:size-3.5 [&::-moz-range-thumb]:border-0 [&::-webkit-slider-thumb]:size-3.5 [&::-webkit-slider-thumb]:appearance-none"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-0 h-1 w-full -translate-y-1/2 rounded-full bg-[rgba(214,225,255,0.04)]"
        />
        <span
          aria-hidden="true"
          style={{ width: thumbCenter }}
          className="pointer-events-none absolute top-1/2 left-0 h-1 -translate-y-1/2 rounded-full bg-[rgba(214,235,253,0.19)]"
        />
        <span
          aria-hidden="true"
          style={{ left: thumbCenter }}
          className="pointer-events-none absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white peer-focus-visible:ring-2 peer-focus-visible:ring-white/60 peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-[#101112]"
        />
      </span>
    </span>
  );
}
