'use client';

import { useEffect, useRef, type KeyboardEvent } from 'react';

import { OaClose, OaSearch } from '@/shared/blocks/icons/oa';
import { cn } from '@/shared/lib/utils';

/**
 * 工具条右端的搜索 —— 一颗**恒显**的放大镜钮 + 一层**绝对定位的覆盖层**。
 *
 * 点放大镜后覆盖层从 `w-0` 拉到 160/240px、贴着右簇右端盖住它的一段(宽度过渡
 * 就是它的全部动画);输入即过滤,不需要回车。
 *
 * ## 为什么返回的是 Fragment 而不是单根
 *
 * 覆盖层必须与「展开时会淡出的那一行控件」是**兄弟**,不能是它的后代。右簇让位
 * 靠的是内层行的 `opacity-0`,而覆盖层的框只有 border、没有底色 —— 它盖不住底下
 * 的滑块和筛选钮,只能等那一行自己淡掉。而 opacity 一旦落在祖先上,后代无论写
 * 什么都追不回来:覆盖层若被塞进那一行,展开的搜索框会跟着一起透明,整个搜索
 * 不可见。
 *
 * 所以装配层必须把 `<AssetSearchField>` 挂成**右簇那个 `relative` 容器的直接
 * 子节点**、排在淡出行之后。覆盖层的 `absolute` 也正是以那层 `relative` 为基准
 * 定位的 —— 本组件不自带定位祖先:它要贴着右簇的右端展开,自己包一层就只剩
 * 放大镜那 32px 可占。
 *
 * ## 两种形态仍住在同一个组件里
 *
 * 关闭之后焦点必须回到放大镜钮。拆成两个组件的话两个 ref 分家,焦点只能靠装配层
 * 再传一个 ref 绕回来,而那正是最容易忘的一步(忘了的表现是:按 Esc 收起搜索,
 * 焦点掉回 body,再按 Tab 从页面开头重新走一遍)。放在一起之后两个 ref 都在本
 * 组件手里。
 *
 * 两个节点都**恒挂**、靠 class 换形态,而不是「open 渲染框、close 渲染钮」的两个
 * 分支 —— 卸载重建会同时丢掉 ref、焦点,以及那段宽度过渡的起点(元素得在
 * 前后两帧都活着,动画才有得插值)。
 *
 * ## 关闭即清空,而且只在这一处清
 *
 * 实测再点开时框是空的。清空与关闭因此必须发生在同一个函数里:分开写就一定
 * 会有某条路径(✕ / Esc / 装配层自己收起)关了却没清 —— 那时用户看到的是一个
 * 空搜索框配一个仍被上次关键词筛着的网格,而他没有任何办法把那个词找回来改掉。
 *
 * ## 去抖不在这里
 *
 * 本组件是**零延迟受控回显**:用户敲什么框里就是什么。300ms 去抖在
 * `useAssetLibrary` 内部(它同时是 `filterKey` 的产出方,去抖必须与取数在同一
 * 处,否则选中态会跟着每一次击键被清空)。所以这里的 `value` 是原始输入。
 *
 * ## `!` 后缀不是随手加的
 *
 * `global.css:38-46` 的 `input,select,textarea{…bg-background}` 与
 * `button{…border-border}` 编译后**不带 layer**,压过 `@layer utilities` 里的
 * Tailwind 类。所以输入框的 `bg-transparent`、钮上的 `border-*` 必须写成
 * `bg-transparent!` / `border-[…]!`:前者不加会在展开的搜索框里嵌一块 `#090a0a`
 * 深底,后者不加会让边框色被 `var(--border)` 顶掉(粗细看着对、色不对)。
 */

export interface AssetSearchFieldProps {
  open: boolean;
  /** 原始输入(未去抖)。`undefined` 的筛选态在装配层折成 `''`。 */
  value: string;
  onChange: (next: string) => void;
  /** 只报告意图;开关态由装配层持有(它还要据此把右簇其余控件淡掉)。 */
  onOpenChange: (open: boolean) => void;
  className?: string;
}

export function AssetSearchField({
  open,
  value,
  onChange,
  onOpenChange,
  className,
}: AssetSearchFieldProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  /** 初值取当前 open,于是**挂载那一帧不动焦点**,只有真正的开合才移动它。 */
  const wasOpenRef = useRef(open);

  useEffect(() => {
    // 深链带 `?q=cat` 进来时组件就是以展开态挂载的;那时把焦点抢进输入框会
    // 让用户刚落地就被拽到工具条上,页面也会跟着滚。所以只认「变化」。
    if (wasOpenRef.current === open) return;
    wasOpenRef.current = open;
    const target = open ? inputRef.current : toggleRef.current;
    target?.focus({ preventScroll: true });
  }, [open]);

  const close = () => {
    // 先清后关,两件事一次做完 —— 理由见文件头注。
    if (value !== '') onChange('');
    onOpenChange(false);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    /*
     * 必须拦住冒泡:资产库可能开在 Radix Dialog 里(`ImageHistoryDialog`),
     * 而 Radix 的 Esc 监听挂在 document 上。不拦的话一次 Esc 会同时收起搜索
     * **并且**关掉整个弹层,用户丢掉的是他正在看的那一屏。
     */
    event.stopPropagation();
    close();
  };

  return (
    <>
      <button
        ref={toggleRef}
        type="button"
        data-testid="asset-lib-search-toggle"
        aria-label="Search"
        aria-expanded={open}
        onClick={() => onOpenChange(true)}
        className={cn(
          'flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-[#d3edf8]/[0.11]! text-[#b0b4ba] transition-colors hover:bg-[#ddeaf8]/[0.08]',
          /*
           * 让覆盖层逃出那层 opacity(见头注)把钮也挪到了行外,于是它得自己躲 ——
           * 不躲的话,只有边框没有底色的覆盖层会把它原样透出来。
           */
          open && 'pointer-events-none opacity-0',
          className
        )}
      >
        <OaSearch size={16} className="text-[#edeef0]" />
      </button>

      <div
        /*
         * `absolute` 的基准是装配层右簇那个 `relative` 容器;基准缺失不会报错,
         * 只会让覆盖层跑去贴更外面的某个定位祖先(表现是搜索框飞到工具条外)。
         * `overflow-hidden` + `w-0` 是收起态:宽度归零把内容裁光,所以收起时
         * 不需要额外把里面的节点藏起来,过渡也只需要动 width 一个属性。
         *
         * (那时就是 `w-0`),第一版据此推成了"展开 = 铺满右簇",线上一量发现
         */
        className={cn(
          'absolute top-0 left-0 h-8 overflow-hidden transition-[width] duration-200 ease-out @[440px]/assets:right-0 @[440px]/assets:left-auto',
          open
            ? 'w-[160px] @[664px]/assets:w-[240px]'
            : 'pointer-events-none w-0'
        )}
        aria-hidden={!open}
      >
        <div className="relative flex h-8 w-full cursor-pointer items-center rounded-lg border border-[#d3edf8]/[0.11]! text-[#b0b4ba] transition-[background-color,border-color] duration-200 ease-out hover:bg-[#ddeaf8]/[0.08]">
          <div className="pointer-events-none absolute top-0 bottom-0 left-2 flex items-center justify-center text-[#edeef0]">
            <OaSearch size={16} />
          </div>
          <input
            ref={inputRef}
            /*
             * `type="text"` 而不是 `type="search"`:后者在 WebKit 上自带一个原生
             * 清除叉,与我们右边这个 ✕ 并排出现两个 —— 且原生那个只清值不收起,
             * 两者的行为并不一致。
             */
            type="text"
            data-testid="asset-lib-search-input"
            aria-label="Search assets"
            placeholder="Search"
            autoComplete="off"
            spellCheck={false}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={handleKeyDown}
            /*
             * 收起态整层是 `aria-hidden`,而 `pointer-events-none` 拦得住鼠标拦不住
             * Tab —— 不把 tabIndex 摘掉,键盘用户会 Tab 进一个读屏里根本不存在、
             * 屏幕上也看不见的输入框。
             */
            tabIndex={open ? undefined : -1}
            className={cn(
              'absolute inset-0 rounded-lg bg-transparent! pr-8 pl-8 text-sm text-white transition-opacity duration-150 outline-none placeholder:text-[#b0b4ba]',
              open ? 'opacity-100' : 'pointer-events-none opacity-0'
            )}
          />
          {/*
           * 触屏上更是唯一的 —— 删掉是功能倒退。只在展开时挂,免得收起态多出一个
           * 藏在 `aria-hidden` 里却仍能 Tab 到的钮。位置吃 input 的 `pr-8` 空档,
           * 与左边放大镜按中心线对称(两者中心都距边 16px)。
           */}
          {open && (
            <button
              type="button"
              data-testid="asset-lib-search-clear"
              /*
               * 名字如实说出它做的**两件**事。叫 `Clear search` 会让读屏用户以为按下
               * 之后框还在、可以接着打字,而实际是整个搜索收了回去。
               */
              aria-label="Clear and close search"
              onClick={close}
              className="absolute top-1/2 right-1.5 flex size-5 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full text-[#b0b4ba] transition-colors hover:bg-white/10 hover:text-[#edeef0]"
            >
              <OaClose size={14} />
            </button>
          )}
        </div>
      </div>
    </>
  );
}
