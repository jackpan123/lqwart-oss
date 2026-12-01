'use client';

/**
 * Audio 域 5 个工作台的**共用表单原子件**。
 *
 * 的音频投放区、create-music 的 Quick Clip / Full Song 双 tab、sound-effect 的
 * tiptap 编辑器壳)留在各自的面里自己写 —— 为一处使用发明一个 props 组合,下一个
 * 人读到的就是一个没人能改的黑箱。
 *
 * ## 导出清单(后续 5 个工作台按这份对接)
 *
 * | 部件 | 用在哪几面 |
 * |---|---|
 * | `WorkbenchHeader`  | 5/5 |
 * | `SectionCard`      | 5/5(Prompt / Voice / Voice Control / Song Control / 编号步骤卡) |
 * | `ModelRow`         | voice-over、voice-changer(nav 档);create-music、sound-effect(toggle 档) |
 * | `PromptTextarea`   | voice-over(10,000)、voice-clone(5,000) |
 * | `TemplateChips`    | voice-over、create-music、sound-effect |
 * | `SliderRow`        | voice-over(4 根)、voice-changer(3 根)、sound-effect(1 根) |
 * | `Switch`           | create-music(4 处)、sound-effect(2 处) |
 * | `VoicePickerRow`   | voice-over、voice-changer |
 * | `GenerateBar`      | 5/5 |
 *
 * ## ⚠️ 两条本仓库的坑,改这个文件前先看
 *
 * 1. `global.css` 的裸元素规则(`button` / `textarea` / `input` 上的
 *    `border-*`、`bg-*`)**未分层,优先级压过 Tailwind 工具类**。所以这些标签上
 *    的 `bg-`/`border-` 一律带 `!`。同样的类写在 `<div>` 上却不需要 —— 这个坑
 *    踩过很多次,别「清理」掉那些叹号。
 * 2. 三枚长 path 图标(垃圾桶 / 刷新箭头 / Generate 四星簇)在本轮抓取里被截断,
 *    这里复用 `image-suite/suite-icons` 里同一套图标集的完整版本,不是另画的。
 */
import {
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';

import { Link } from '@/core/i18n/navigation';
import { PromptEditor } from '@/shared/blocks/image-suite/prompt-editor';
import {
  EnhanceIcon,
  RefreshArrowIcon,
  TrashBoldIcon,
} from '@/shared/blocks/image-suite/suite-icons';
import { useSharedFormCopy } from '@/shared/blocks/studio/shared-form-copy';

import {
  ChevronLeftIcon,
  ChevronRightIcon,
  InfoCircleIcon,
  QuestionMarkIcon,
  TemplateDocIcon,
} from './icons';

import { X } from 'lucide-react';

/**
 * 幽灵按钮(头部返回 / 工具条那批):透明底,hover 才浮出一层 8% 的白。
 *
 * (`disabled:text-text-icon-disable-default` = rgba(217,237,255,0.36)),再叠 opacity .5。少这一句时,空稿首帧那枚垃圾桶按
 * 而这正是 Prompt 卡首屏就能看见的一处。
 * 文字色不受 global.css 裸 button 规则影响(那条只管 border/outline/cursor),
 * 所以这一句**不需要** `!`。
 */
const GHOST_BUTTON =
  'flex items-center justify-center !bg-transparent !border-0 transition-colors ' +
  'hover:!bg-[rgba(221,234,248,0.08)] active:!bg-[rgba(211,237,248,0.11)] ' +
  'disabled:pointer-events-none disabled:opacity-50 disabled:text-[rgba(217,237,255,0.36)] ' +
  'focus-visible:outline-none';

/** 区块卡的卡壳(Prompt / Voice / *Control 全用这一层)。 */
const SECTION_SHELL =
  'relative flex w-full flex-col items-stretch gap-[4px] rounded-[16px] ' +
  'border border-[rgba(214,225,255,0.02)] bg-[#16181a] p-[4px]';

/* ------------------------------------------------------------------ *
 * 1. 工作台头部
 * ------------------------------------------------------------------ */

/**
 * 工作台头部:返回箭头 + 标题 + 右侧 ⓘ。
 *
 * 高度 56、内距 8 —— 与域页 header **同一套几何**,所以从域页点进工作台时标题
 * 不会跳行。返回给 `backHref` 就是真链接(可中键新开);只给 `onBack` 则是
 * `history.back()` 那种回退,由调用方决定。
 */
export function WorkbenchHeader({
  title,
  backHref,
  onBack,
  onInfo,
  infoLabel = 'About this tool',
}: {
  title: string;
  backHref?: string;
  onBack?: () => void;
  /**
   * 不给就不渲染右侧 ⓘ。
   *
   * create-music / create-sound-effect / voice-clone 免登录 SSR 头部只有返回钮+标题。
   * 所以 ⓘ 的有无**逐面核**,别一刀切;教程预览体系我们还没有,有 ⓘ 的面暂以
   * 点击说明顶位。
   */
  onInfo?: () => void;
  infoLabel?: string;
}) {
  const formCopy = useSharedFormCopy();
  const backClass = `${GHOST_BUTTON} size-10 shrink-0 rounded-full text-[#b0b4ba] [&_svg]:size-5`;

  return (
    <header className="flex h-[56px] shrink-0 items-center gap-1 px-[8px] py-[8px] md:gap-0">
      <div className="flex min-w-0 items-center md:flex-1">
        {backHref ? (
          <Link
            href={backHref}
            aria-label={formCopy('Back')}
            className={backClass}
          >
            <ChevronLeftIcon />
          </Link>
        ) : (
          <button
            type="button"
            aria-label={formCopy('Back')}
            onClick={onBack}
            className={backClass}
          >
            <ChevronLeftIcon />
          </button>
        )}
        {/* `font-sans` 而不是不写:global.css:15-20 的 `@layer base` 里有一条
            无条件的 `h1,h2,h3,h4 { font-family: var(--font-display) }`,不写就
            工作台 h1 与面板 h1 都是 `ui-sans-serif, system-ui`,**只有 7 张卡的
            卡名**才带 `font-bricolage-grotesque`(规格里那 8 处 class 全在卡名上)。*/}
        <h1 className="ml-[8px] flex min-w-0 items-center font-sans text-[16px] leading-[24px] font-semibold tracking-[-0.12px] text-white">
          <span className="line-clamp-1 text-ellipsis">{formCopy(title)}</span>
        </h1>
      </div>
      {onInfo ? (
        <button
          type="button"
          aria-label={formCopy(infoLabel)}
          onClick={onInfo}
          className={`${GHOST_BUTTON} size-8 shrink-0 rounded-full text-white opacity-[0.88] hover:opacity-100 [&_svg]:size-4`}
        >
          <InfoCircleIcon />
        </button>
      ) : null}
    </header>
  );
}

/* ------------------------------------------------------------------ *
 * 2. 区块卡片容器
 * ------------------------------------------------------------------ */

/**
 * 区块卡(Prompt / Voice / Voice Control / Song Control / `1. …` 编号步骤)。
 *
 * 卡壳 4px 内距,头自己垫 `px-[12px] py-[8px]`,body 默认再垫
 * `px-[12px] pb-[12px]`——**Prompt 那一档要显式传 `bodyClassName=""`**:它的内容
 * 是下沉输入框,自己就是贴边的。
 */
export function SectionCard({
  title,
  badge,
  titleTrailing,
  actions,
  className = '',
  bodyClassName = 'px-[12px] pb-[12px]',
  children,
}: {
  title: string;
  /** 标题右侧的小胶囊(实测只有 `Optional` 一种文案)。 */
  badge?: string;
  /** 标题**内部**尾随的东西(create-music 的 ⓘ 就长在 h3 里)。 */
  titleTrailing?: ReactNode;
  actions?: ReactNode;
  /** 卡壳附加类(create-music / sound-effect 的 Prompt 卡要 `flex-1`)。 */
  className?: string;
  /** body 内距;Prompt 档传空串。 */
  bodyClassName?: string;
  children: ReactNode;
}) {
  const formCopy = useSharedFormCopy();
  return (
    <section className={`${SECTION_SHELL} ${className}`}>
      <div className="relative flex w-full flex-col gap-[4px] rounded-[18px] px-[12px] py-[8px] outline-none">
        <div className="flex w-full items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-[8px]">
            {/*
             * `font-sans` 不是多余的:global.css:15-20 有一条无条件的
             * `h1,h2,h3,h4 { font-family: var(--font-display) }`(= Bricolage
             * Grotesque),不压掉的话这几个 14px/600 标题会渲染成展示体,跟面内
             * 其它文字、以及 image/video 域同规格的标题(image-suite/fields.tsx:72
             * class 里没有任何字体工具类 —— 也就是「跟着正文走」。
             */}
            <h3 className="truncate font-sans text-[14px] leading-[20px] font-semibold text-white">
              {titleTrailing ? (
                <span className="flex items-center gap-[6px]">
                  <span>{formCopy(title)}</span>
                  {titleTrailing}
                </span>
              ) : (
                title
              )}
            </h3>
            {badge ? (
              <span className="rounded-[65px] bg-[rgba(221,234,248,0.08)] px-1.5 py-0.5 text-[11px] leading-4 font-medium text-[#696e77]">
                {badge}
              </span>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-1">{actions}</div>
        </div>
      </div>
      <div className={`w-full ${bodyClassName}`}>{children}</div>
    </section>
  );
}

/* ------------------------------------------------------------------ *
 * 3. 模型行 / 开关行
 * ------------------------------------------------------------------ */

/**
 * - `nav`(默认):voice-over / voice-changer 的「Audio Model」行 —— 整行可点,
 *   右端一枚细 ›,点开模型选择面板。
 * - `toggle`:create-music 的 Instrumental、sound-effect 的 Loop —— 右端是
 *   `<Switch>`。**这一档必须是 `<div>`**:开关本身是 `<button>`,套在按钮里是
 *   非法嵌套,浏览器会把 DOM 拆开,点击行为随之乱掉。
 */
export function ModelRow({
  caption,
  value,
  icon,
  variant = 'nav',
  trailing,
  onClick,
  disabled = false,
}: {
  /** 上行小字(`Audio Model` / `Instrumental` / `Loop`)。 */
  caption: string;
  /** 下行值(模型名 / `Off`)。 */
  value: string;
  /** 左侧 48×48 槽里的 24px 图标;不给就留空槽(不猜厂标)。 */
  icon?: ReactNode;
  variant?: 'nav' | 'toggle';
  /** `toggle` 档的右端控件(通常是 `<Switch>`);`nav` 档缺省是细 ›。 */
  trailing?: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
}) {
  const formCopy = useSharedFormCopy();
  const shell =
    'group inline-flex w-full items-center gap-[12px] self-stretch overflow-hidden rounded-[16px] ' +
    '!border !border-[rgba(214,225,255,0.02)] !bg-[#16181a] py-[4px] pr-[10px] pl-[4px] text-left ' +
    'transition-colors hover:!bg-[rgba(214,225,255,0.04)] ' +
    'disabled:pointer-events-none disabled:opacity-50';

  const inner = (
    <>
      <span className="flex size-[48px] shrink-0 flex-col items-center justify-center gap-[10px] overflow-hidden rounded-[12px] bg-[rgba(214,225,255,0.04)] p-[8px] text-[#edeef0]">
        <span className="relative flex size-[24px] shrink-0 items-center justify-center overflow-hidden">
          {icon}
        </span>
      </span>
      <span className="inline-flex min-w-0 flex-1 flex-col items-start justify-center">
        <span className="line-clamp-1 w-full py-[2px] text-[12px] leading-[16px] font-medium text-[#696e77]">
          {formCopy(caption)}
        </span>
        <span className="inline-flex w-full flex-wrap items-center gap-1 text-[14px] leading-[20px] font-medium text-[#edeef0]">
          <span className="truncate">{value}</span>
        </span>
      </span>
      {variant === 'toggle' ? (
        /*
         * 槽高 24,20 高的开关贴在槽顶 —— 换算下来开关
         * 比行的垂直中心高 2px。这里用「固定 24 高 + items-start」把同一位置钉
         * `data-model-row-control` 供下面的整行点击识别「这一下点在开关自己身上」。
         */
        <span data-model-row-control className="flex h-6 shrink-0 items-start">
          {trailing}
        </span>
      ) : (
        <span className="flex shrink-0 items-center gap-2">
          {trailing ?? (
            <span className="flex size-[16.667px] items-center justify-center overflow-hidden text-[#696e77]">
              <ChevronRightIcon size={17} />
            </span>
          )}
        </span>
      )}
    </>
  );

  if (variant === 'toggle') {
    /*
     * 「整行会亮、光标却是箭头、点了也没反应」,三样自相矛盾。
     *
     * 外壳仍必须是 <div>(开关自己是 <button>,套按钮非法嵌套)。整行点击只在
     * 调用方传了 onClick 时才转发,并且要放掉落在开关身上的那一下:开关已经翻过
     * 一次,整行再处理就会立刻翻回去。键盘可达性由内部那颗开关按钮提供,所以
     * 这里**不**给 div 加 tabIndex —— 加了就是一个重复的 Tab 停靠点。
     */
    const handleRowClick = (event: MouseEvent<HTMLDivElement>) => {
      if (!onClick) return;
      if (
        event.target instanceof Element &&
        event.target.closest('[data-model-row-control]')
      ) {
        return;
      }
      onClick();
    };

    return (
      <div className={`${shell} cursor-pointer`} onClick={handleRowClick}>
        {inner}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`${shell} cursor-pointer`}
    >
      {inner}
    </button>
  );
}

/* ------------------------------------------------------------------ *
 * 4. Prompt 文本域
 * ------------------------------------------------------------------ */

/**
 * 下沉式 Prompt 输入框:文本域 + 底部工具条(🗑 清空 + 右下计数)。
 *
 * `maxLength` 逐面不同(voice-over 10,000 / voice-clone 5,000),计数串按千分位
 *
 * **不要**硬塞进这里:那两面自己渲染同一层下沉壳即可。
 */
export function PromptTextarea({
  value,
  onChange,
  placeholder,
  maxLength = 10_000,
  onClear,
  toolbarExtra,
  ariaLabel = 'Prompt',
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  maxLength?: number;
  /** 不给就用「清空」的默认语义(置空);给了以调用方为准。 */
  onClear?: () => void;
  /** 工具条上垃圾桶右边的额外按钮(某些面有润色 / 灵感入口)。 */
  toolbarExtra?: ReactNode;
  ariaLabel?: string;
}) {
  const formCopy = useSharedFormCopy();
  const empty = value.length === 0;

  return (
    <div className="relative flex w-full flex-col gap-1 rounded-xl border border-[rgba(211,237,248,0.11)] bg-[#101112] p-1">
      <div className="flex min-h-0 w-full flex-col px-2 pt-1.5 pb-4">
        {/*
          高度恒等于 min-height,长文只能在框内滚、撑不动外层 —— 换成
          contenteditable 后框随内容长高(见 image-suite/prompt-editor.tsx)。
        */}
        <PromptEditor
          value={value}
          onChange={onChange}
          placeholder={formCopy(placeholder)}
          ariaLabel={formCopy(ariaLabel ?? 'Prompt')}
          minHeight={100}
          maxLength={maxLength}
          className="text-[13px] leading-5 text-white"
        />
      </div>
      <div className="flex w-full flex-wrap items-center justify-start gap-y-1 self-stretch">
        <button
          type="button"
          aria-label={formCopy('Clear prompt')}
          disabled={empty}
          onClick={() => (onClear ? onClear() : onChange(''))}
          className={`${GHOST_BUTTON} size-9 rounded-lg text-[#b0b4ba] [&_svg]:size-4`}
        >
          <TrashBoldIcon />
        </button>
        {toolbarExtra}
        <span
          className={`ml-auto pr-2 text-[12px] tabular-nums ${
            value.length >= maxLength ? 'text-[#ff9592]' : 'text-[#696e77]'
          }`}
        >
          {value.length.toLocaleString('en-US')}/
          {maxLength.toLocaleString('en-US')}
        </span>
      </div>
    </div>
  );
}

/**
 * 投放区副行里那颗 `History` —— 与主区域是**两个动作位**(主区域开系统文件
 * 选择器,History 开素材库),所以必须 `stopPropagation`,否则点它会连带触发
 * 外层那次文件选择。
 *
 * 那份没导出;两个域各写一份是既成事实,这里至少让音频域两面共用一份)。
 * voice-clone / voice-changer 两面都用它,所以放在共用件里。
 */
export function HistoryLink({ onClick }: { onClick: () => void }) {
  const formCopy = useSharedFormCopy();
  return (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      className="cursor-pointer text-[#b0b4ba] underline underline-offset-2 transition-colors hover:text-white"
    >
      {formCopy('History')}
    </button>
  );
}

/* ------------------------------------------------------------------ *
 * 5. 快捷模板胶囊行
 * ------------------------------------------------------------------ */

export type TemplateChip = {
  label: string;
  /** 逐颗覆盖图标;缺省是文档图标(Create Music / sound-effect 各自换过)。 */
  icon?: ReactNode;
};

/**
 * 「换一批」抽签:从池子里**无放回随机抽 n 颗**。
 *
 *   () => { let pool=[...POOL], out=[]; while(out.length<4 && pool.length)
 *             out.push(...pool.splice(Math.floor(Math.random()*pool.length),1));
 *           return out }
 *
 * 每次都可能是新组合,我们只有三种固定面孔),而且池子被切成三批之后新增一颗
 * 就得手动决定塞进哪一批。三面共用这一个函数,别再各写各的。
 **/
export function pickChipBatch<T>(pool: readonly T[], size = 4): T[] {
  const rest = [...pool];
  const out: T[] = [];
  while (out.length < size && rest.length > 0) {
    out.push(...rest.splice(Math.floor(Math.random() * rest.length), 1));
  }
  return out;
}

/**
 * Prompt 下面那一行快捷模板胶囊 + 右端「换一批」。
 *
 * 移动端两列(`flex-[1_1_calc(50%-4px)]` + `max-w-[calc(50%-4px)]`),md 起改成
 * gap 8 的行里会算出比一半还宽,第二颗直接被挤到下一行。
 *
 * 胶囊**没有 hover 底色**:voice-over / create-music / sound-effect 三面各 4 颗、
 * /119/126/133、/91/98/105),里面
 * `hover:` 工具类(同页 ModelRow、旁边那枚刷新钮都带着),所以这不是「抓取时漏了
 * 悬停态」而是确实没有 —— 此前顺手加的那层 8% 白已撤掉。
 */
export function TemplateChips({
  items,
  onPick,
  onShuffle,
  activeLabel,
  activeTone = 'brand',
}: {
  items: TemplateChip[];
  onPick: (label: string) => void;
  onShuffle?: () => void;
  /**
   * 相同)—— 所以用户把提示词改掉一个字,高亮就自己灭了,而按下刷新换到另一批
   * 之后原来那颗只要还在这一批里就仍然亮着。用「点击时记一个 label」实现不了
   * 这两件事,所以受控值由调用方按内容算出来传进来。
   */
  activeLabel?: string;
  /**
   * create-music / create-sound-effect 是 `bg-background-brand-soft` +
   * brand 文字与描边;create-voice-over 是 `bg-background-container-panel-surface`
   */
  activeTone?: 'brand' | 'neutral';
}) {
  const formCopy = useSharedFormCopy();
  return (
    <div className="flex w-full min-w-0 items-start gap-2 md:items-center">
      <div className="flex min-w-0 flex-1 flex-wrap gap-2">
        {items.map((chip) => {
          const active = chip.label === activeLabel;
          return (
            <button
              key={chip.label}
              type="button"
              aria-pressed={active}
              title={formCopy(chip.label)}
              onClick={() => onPick(chip.label)}
              className={`flex max-w-[calc(50%-4px)] min-w-0 flex-[1_1_calc(50%-4px)] cursor-pointer items-center gap-[6px] rounded-[10px] !border px-[10px] py-[6px] text-[12px] font-semibold transition-colors md:max-w-none md:flex-[0_1_auto] ${
                !active
                  ? '!border-[rgba(211,237,248,0.11)] !bg-[#121314] text-[#696e77]'
                  : activeTone === 'neutral'
                    ? // voice-over:只提亮底与字,描边保持未选中那一档。
                      '!border-[rgba(211,237,248,0.11)] !bg-[#1f2124] text-[#edeef0]'
                    : // music / sound-effect:brand-soft。粉色的落点取本域已有的
                      // 那一个 —— voice-select-dialog 与 voice-library-overlay 的
                      // 选中底都是 rgba(251,35,194,0.12),别再新起一个色。
                      '!border-[rgba(251,35,194,0.45)] !bg-[rgba(251,35,194,0.12)] text-[#ff82db]'
              }`}
            >
              <span className="flex size-[14px] shrink-0 items-center justify-center">
                {chip.icon ?? <TemplateDocIcon />}
              </span>
              <span className="truncate">{formCopy(chip.label)}</span>
            </button>
          );
        })}
      </div>
      {onShuffle ? (
        <button
          type="button"
          aria-label={formCopy('Shuffle suggestions')}
          onClick={onShuffle}
          className={`${GHOST_BUTTON} size-8 shrink-0 rounded-[10px] text-[#b0b4ba] [&_svg]:size-4`}
        >
          <RefreshArrowIcon />
        </button>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * 6. 带数值的滑杆
 * ------------------------------------------------------------------ */

/**
 * 轨道用**原生 `input[type=range]`**,不自绘。
 *
 * 拖拽、点轨道跳位、触摸、方向键 / Home / End、`role="slider"` 全是原生白送的;
 * 自绘一个 `div[role=slider]` 得把这些逐条手写,漏一条就是「看着像滑块、用起来
 * 不是」。皮肤靠 `appearance-none` + 伪元素改,与 image-suite/fields.tsx 的
 * SliderField 同一手法(那份已经在线上跑了)。
 */
const RANGE_CLASS =
  'h-1.5 w-full cursor-pointer appearance-none rounded-full outline-none !border-0 ' +
  '[&::-moz-range-thumb]:size-[18px] [&::-moz-range-thumb]:cursor-pointer [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border [&::-moz-range-thumb]:border-[#d6e1ff]/[0.12] [&::-moz-range-thumb]:bg-white ' +
  '[&::-webkit-slider-thumb]:size-[18px] [&::-webkit-slider-thumb]:cursor-pointer [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border [&::-webkit-slider-thumb]:border-[#d6e1ff]/[0.12] [&::-webkit-slider-thumb]:bg-white';

function rangeBackground(min: number, max: number, value: number): string {
  const span = max - min;
  const filled = span > 0 ? ((value - min) / span) * 100 : 0;
  const clamped = Math.min(100, Math.max(0, filled));
  return `linear-gradient(to right, #ff82db 0%, #ff82db ${clamped}%, rgba(221,234,248,0.08) ${clamped}%, rgba(221,234,248,0.08) 100%)`;
}

/**
 * - `inset`(voice-over / voice-changer):端点说明在**框内**,与读数一样是次级灰。
 * - `stacked`(sound-effect):端点说明掉到**框外**一行,连读数一起提亮成主色。
 **/
export function SliderRow({
  title,
  value,
  min,
  max,
  step = 0.01,
  precision = 2,
  minLabel,
  maxLabel,
  variant = 'inset',
  onChange,
  infoTip,
  infoLabel,
}: {
  title: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  precision?: number;
  /** 左端说明文字(如 `More stable`);不给就不渲染那一行。 */
  minLabel?: string;
  maxLabel?: string;
  variant?: 'inset' | 'stacked';
  onChange: (value: number) => void;
  /**
   * 给了就在标题右边挂一枚 16px 帮助点(圈内「?」+ 悬停气泡,内容就是这个节点)。
   * `QuestionMark` + `onMouseEnter` 打开的锚定气泡(见 InfoHoverTip 的注)。
   */
  infoTip?: ReactNode;
  infoLabel?: string;
}) {
  const formCopy = useSharedFormCopy();
  const readout = value.toFixed(precision);
  const endpoints = minLabel != null || maxLabel != null;
  const track = (
    <div className="flex h-6 w-full flex-col items-start justify-center">
      <input
        type="range"
        aria-label={formCopy(title)}
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        className={RANGE_CLASS}
        style={{ background: rangeBackground(min, max, value) }}
      />
    </div>
  );

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <span className="text-[14px] font-medium text-white">
            {formCopy(title)}
          </span>
          {infoTip != null ? (
            <InfoHoverTip label={formCopy(infoLabel ?? 'Info')}>
              {infoTip}
            </InfoHoverTip>
          ) : null}
        </div>
        <span
          className={
            variant === 'stacked'
              ? 'text-[12px] text-white tabular-nums'
              : 'text-[12px] text-[#696e77]'
          }
        >
          {readout}
        </span>
      </div>

      {variant === 'stacked' ? (
        <div className="flex flex-col gap-1">
          <div className="flex w-full flex-col items-center justify-center gap-[2px] rounded-[12px] border border-solid border-[rgba(214,225,255,0.12)] bg-[#16181a] p-[12px]">
            {track}
          </div>
          {endpoints ? (
            <div className="flex justify-between px-[12px] text-[12px] leading-[16px] font-medium text-white">
              <span>{formCopy(minLabel)}</span>
              <span>{formCopy(maxLabel)}</span>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="flex w-full flex-col items-center justify-center gap-[2px] rounded-[12px] border border-solid border-[rgba(214,225,255,0.12)] bg-[#16181a] p-[12px]">
          {track}
          {endpoints ? (
            <div className="flex w-full items-start justify-between text-[12px] leading-[16px] font-medium text-[#696e77]">
              <p className="shrink-0">{formCopy(minLabel)}</p>
              <p className="shrink-0">{formCopy(maxLabel)}</p>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * 7. 开关
 * ------------------------------------------------------------------ */

/**
 * 语义与键盘行为(Space/Enter 翻转)浏览器已经给全,不值得为此拉一个依赖。
 *
 * ⚠️ 底色写在 `<button>` 上,**必须带 `!`**(global.css 那条裸元素规则会赢)。
 * `cursor` 同理:global.css:44-46 的 `button { cursor: pointer }` 未分层,普通的
 * `disabled:cursor-not-allowed` 会被它压掉,变成一句永远不生效的死类 —— 所以那句
 * 也带 `!`。 / 。
 *
 * 禁用态**轨道和拇指是两笔**:轨道 `disabled:bg-background-disable-solidsoft`
 * = rgba(221,234,248,0.08),拇指
 * `data-[disabled]:bg-background-disable-fixed-white-surface`
 * = rgba(255,255,255,0.2)。此前只做了轨道,拇指仍按 checked
 * 画成纯白 —— 灰轨道上顶一颗全白拇指,看着像「还能点」。今天没有调用点传
 * `disabled`,所以这是一处潜伏偏差,补上是为了下一个人传的时候不用再查一遍。
 */
export function Switch({
  checked,
  onChange,
  label,
  disabled = false,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** 可访问名(旁边那行小字往往不是 <label>,所以这里必须显式给)。 */
  label: string;
  disabled?: boolean;
}) {
  const formCopy = useSharedFormCopy();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={formCopy(label)}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-5 w-8 shrink-0 cursor-pointer rounded-[50px] !border-0 p-[2px] transition-colors duration-200 ease-in-out focus-visible:ring-2 focus-visible:ring-[rgba(255,54,195,0.7)] focus-visible:ring-offset-2 focus-visible:outline-none disabled:!cursor-not-allowed ${
        disabled
          ? '!bg-[rgba(221,234,248,0.08)]'
          : checked
            ? '!bg-[#fb23c2]'
            : '!bg-[#696e77]'
      }`}
    >
      {/* 拇指的位移和颜色是两件独立的事:禁用时**位置照常**跟着 checked 走
          禁用色接管。所以这里位移与配色分开算,别合成一个三元。 */}
      <span
        aria-hidden
        className={`pointer-events-none block size-4 rounded-full shadow-lg transition-transform duration-200 ease-in-out ${
          checked ? 'translate-x-3' : 'translate-x-0'
        } ${
          disabled
            ? 'bg-[rgba(255,255,255,0.2)]'
            : checked
              ? 'bg-white'
              : 'bg-white/50'
        }`}
      />
    </button>
  );
}

/* ------------------------------------------------------------------ *
 * 8. 语音选择行
 * ------------------------------------------------------------------ */

/**
 * 70 高的语音选择卡(voice-over 的 Voice 区、voice-changer 的 `2. Select Voice`
 *
 * 44px 方块去拉素材,也不会因为「没图」渲染成灰块。
 *
 * 这枚按钮**既没有 hover 底色也没有 transition**: 与
 * 的 `transition-colors hover:!bg-[rgba(214,225,255,0.04)]` 是从 ModelRow 顺手抄
 */
export function VoicePickerRow({
  name,
  meta,
  initial,
  avatarGradient = 'linear-gradient(135deg, rgb(150, 251, 196) 0%, rgb(249, 245, 134) 50%, rgb(243, 159, 134) 100%)',
  onClick,
}: {
  name: string;
  meta: string;
  initial: string;
  avatarGradient?: string;
  onClick?: () => void;
}) {
  const formCopy = useSharedFormCopy();
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full cursor-pointer items-center gap-3 rounded-[18px] !border !border-[rgba(211,237,248,0.11)] !bg-[#16181a] px-[12px] py-[12px] text-left"
    >
      <span
        aria-hidden
        className="flex size-[44px] shrink-0 items-center justify-center rounded-[12px] text-[18px] leading-[27px] font-semibold text-white/85"
        style={{ backgroundImage: avatarGradient }}
      >
        {initial}
      </span>
      <span className="flex min-w-0 flex-col gap-1">
        <span className="truncate text-[14px] leading-[21px] font-semibold text-white">
          {name}
        </span>
        <span className="line-clamp-1 text-[12px] leading-[18px] text-[#696e77]">
          {meta
            .split(' · ')
            .map((part) => formCopy(part))
            .join(' · ')}
        </span>
      </span>
      <span className="ml-auto flex size-[18px] shrink-0 items-center justify-center text-[#696e77]">
        <ChevronRightIcon size={18} />
      </span>
    </button>
  );
}

/* ------------------------------------------------------------------ *
 * 9. 底部 Generate 条
 * ------------------------------------------------------------------ */

/**
 * 粘底的 Generate 条。
 *
 * 价签来自 **model_price 投影**(各面传进来的 `model.credits`),不是 data.ts 那一
 *
 * 正常 CAPTURED 扣分;sound-effect 仍 `PROVIDER_FAILED`(根因待复测)。
 *
 * ⚠️ 这段注释**曾经**写着「本轮不接真实生成、5 个面都只做表单 UI」,而代码在
 * 2026-08-17 就接上了 —— 注释比代码晚了一整轮,五个 workbench 的头注全部同款漂移。
 * 过时的注释比没有注释更贵:下一个人据此以为音频还没落地,会做出完全错误的判断。
 *
 * 原来那条纪律仍然成立、且已由代码实现:face-swap 曾因落到无该能力的模型「点了
 * 必失败」而用户已付过钱 —— 所以查不到 registry 模型时这颗按钮是**禁用**的
 * (各面的 `generation.ready`),宁可按钮不能用,也不做必失败的提交。
 *
 * 那两条 inset 阴影是按钮的「厚度」(底 4px 暗边 + 顶 1px 亮边),不是装饰:
 * 去掉之后按钮会瘪成一块纯色,`active:translate-y-px` 的按压手感也就没有了。
 *
 * `disabled:!cursor-not-allowed` 的叹号是必需的:global.css:44-46 有一条**未分层**
 * 的 `button { cursor: pointer }`,不带 `!` 时它压过 Tailwind 工具类,这句就成了
 * 死类。而这条不是理论问题 —— 5 个面首帧的 Generate 都是禁用态(Prompt 空),
 * 悬停却给手型,等于告诉用户「点得动」。
 */
export function GenerateBar({
  credits,
  label = 'Generate',
  disabled = false,
  onClick,
  children,
}: {
  /**
   * 标价。~~来自 data.ts 的 AUDIO_TOOL_CREDITS~~ —— 那是接 registry 之前的
   * 老话:现在各面传的是 model_price 投影的现行价(unit='second' 的面传
   * 「每秒积分 × 计费秒数」的乘积,voice-changer 0072 起),data.ts 数字只做
   * 未上架时的兜底显示。别在面里自己抄死数字这半句仍然成立。
   */
  credits: number;
  label?: string;
  disabled?: boolean;
  onClick?: () => void;
  children?: ReactNode;
}) {
  const formCopy = useSharedFormCopy();
  return (
    <div className="sticky bottom-0 z-20 flex flex-row items-center justify-between gap-4 bg-[#121314]/95 px-[12px] py-4 backdrop-blur-md">
      <div className="flex w-full min-w-40 flex-1 flex-row items-stretch gap-2">
        {children}
        <button
          type="button"
          disabled={disabled}
          onClick={onClick}
          className="group inline-flex w-full min-w-0 cursor-pointer items-center justify-center gap-[6px] overflow-hidden rounded-[12px] !border-0 !bg-[#fb23c2] px-[8px] pt-[8px] pb-[12px] shadow-[inset_0_-4px_0_0_#ed00b5,inset_0_1px_0_0_#ed00b5] transition hover:brightness-105 active:translate-y-px disabled:!cursor-not-allowed disabled:opacity-50 disabled:hover:brightness-100 disabled:active:translate-y-0"
        >
          {/* 不带字体类: 的类串是
              `min-w-0 truncate text-[15px] font-bold leading-[24px] tracking-[-0.08px]`
              —— 没有任何 font-*,跟正文走。span 不吃 global.css 的 heading 规则,
              所以这里删掉 `font-display` 就够了,不用再写 `font-sans`。 */}
          <span className="min-w-0 truncate text-[15px] leading-[24px] font-bold tracking-[-0.08px] text-white">
            {formCopy(label)}
          </span>
          <span className="flex shrink-0 items-center gap-[2px]">
            <span className="flex items-center">
              <EnhanceIcon className="size-4 text-white" />
            </span>
            <span className="text-[15px] leading-[24px] font-bold tracking-[-0.08px] text-white">
              {credits}
            </span>
          </span>
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * 10. 悬停帮助气泡 + 全屏提示词编辑器(create-music / sound-effect 两面共用)
 * ------------------------------------------------------------------ */

/**
 * 表单内帮助点:圈内「?」+ 悬停锚定气泡。
 *
 * `onMouseEnter` 即开、`onMouseLeave` 延迟 150ms 关的顶侧气泡
 * (`R.Content side:"top" sideOffset:4` + 箭头),`aria-haspopup="dialog"`。
 * 150ms 的关延迟不是装饰:气泡里可以有链接(music 面的 Lyria 指南),鼠标从
 * 图标挪进气泡的那一小段路不能把它关掉。此前这批帮助点是「圈内 i + 点击弹
 * 角落 toast」,图标、交互、内容位置三样都不对。
 *
 * 气泡走 `position:fixed` + `createPortal(document.body)`:仓里已栽过三次
 * 「浮层被祖先 overflow 裁掉且不报错」,这批帮助点全长在 overflow-y-auto 的
 * 滚动列里,portal 出去才不吃那一刀。触屏没有 hover,点一下同样打开。
 */
export function InfoHoverTip({
  label,
  children,
}: {
  label: string;
  /** 气泡正文。 */
  children: ReactNode;
}) {
  const formCopy = useSharedFormCopy();
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const closeTimer = useRef<number | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  const open = () => {
    if (closeTimer.current != null) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
    const rect = buttonRef.current?.getBoundingClientRect();
    if (rect) setPos({ left: rect.left + rect.width / 2, top: rect.top - 4 });
  };
  const scheduleClose = () => {
    if (closeTimer.current != null) window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(() => setPos(null), 150);
  };
  useEffect(
    () => () => {
      if (closeTimer.current != null) window.clearTimeout(closeTimer.current);
    },
    []
  );

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-label={formCopy(label)}
        aria-haspopup="dialog"
        aria-expanded={pos != null}
        onMouseEnter={open}
        onMouseLeave={scheduleClose}
        onFocus={open}
        onBlur={scheduleClose}
        onClick={open}
        className={`${GHOST_BUTTON} size-4 rounded-[10px] p-0 text-[#b0b4ba] [&_svg]:size-4`}
      >
        <QuestionMarkIcon />
      </button>
      {pos != null
        ? createPortal(
            <div
              role="dialog"
              aria-label={formCopy(label)}
              onMouseEnter={open}
              onMouseLeave={scheduleClose}
              style={{ left: pos.left, top: pos.top }}
              className="fixed z-[80] -translate-x-1/2 -translate-y-full"
            >
              <div className="max-w-[300px] rounded-[10px] border border-[rgba(214,225,255,0.12)] bg-[#232527] px-3 py-2 text-[12px] leading-[16px] font-medium whitespace-pre-line text-[#edeef0] shadow-[0px_8px_40px_0px_rgba(0,0,0,0.45)]">
                {children}
              </div>
              {/* 箭头:旋转 45° 的小方块,只描右下两边,叠在气泡底沿上。 */}
              <div
                aria-hidden
                className="mx-auto -mt-[5px] size-[10px] rotate-45 rounded-[2px] border-r border-b border-[rgba(214,225,255,0.12)] bg-[#232527]"
              />
            </div>,
            document.body
          )
        : null}
    </>
  );
}

/**
 * 全屏提示词编辑器 —— Prompt 卡头右端「Expand」钮(Maximize 图标)的目标形态。
 *
 * 点击把描述卡展开成全屏编辑态 —— **不是复制按钮**(此前两面都把它做成了
 * 「复制描述」,图标还是 Maximize 被抓断第三条箭头 path 后的残件)。
 *
 * 形态照 image-suite/prompt-tools-dialogs.tsx 的 PromptExpandDialog(同一
 * 语义的既有先例):居中大模态 + 大号 textarea,双向绑定同一 prompt state。
 * 不直接 import 那份:它的标题写死 "Describe your image" 且归 Image 链领地。
 */
export function PromptExpandDialog({
  open,
  title,
  value,
  placeholder,
  maxLength,
  onChange,
  onClose,
}: {
  open: boolean;
  /** 卡名原样(`Describe your song` / `Describe the sound`)。 */
  title: string;
  value: string;
  placeholder: string;
  /** 与面内输入框同一道闸(端点包络),全屏态不能放进面内打不进的字。 */
  maxLength?: number;
  onChange: (value: string) => void;
  onClose: () => void;
}) {
  const formCopy = useSharedFormCopy();
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={formCopy(title)}
        className="flex h-[min(560px,84vh)] w-[min(1080px,100%)] flex-col rounded-[16px] border border-white/10 bg-[#161718] shadow-[0px_8px_64px_0px_rgba(0,0,0,0.55)]"
      >
        <div className="flex items-center justify-between px-5 py-4">
          <h2 className="text-[15px] font-semibold text-white">
            {formCopy(title)}
          </h2>
          <button
            type="button"
            aria-label={formCopy('Close')}
            onClick={onClose}
            className="flex size-7 cursor-pointer items-center justify-center rounded-full !border-0 !bg-transparent text-[#9ba1a6] transition-colors hover:!bg-white/10 hover:text-white"
          >
            <X size={15} aria-hidden />
          </button>
        </div>
        <div className="min-h-0 flex-1 px-5 pb-5">
          {/* eslint-disable-next-line jsx-a11y/no-autofocus -- 打开就是为了打字 */}
          <textarea
            autoFocus
            aria-label={formCopy(title)}
            placeholder={formCopy(placeholder)}
            value={value}
            maxLength={maxLength}
            onChange={(event) => onChange(event.target.value)}
            className="h-full w-full resize-none rounded-[12px] !border !border-white/10 !bg-black/25 p-4 text-[14px] leading-relaxed text-[#edeef0] outline-none placeholder:text-[#5c6166]"
          />
        </div>
      </div>
    </div>
  );
}
