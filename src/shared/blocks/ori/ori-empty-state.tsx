'use client';

/** Welcome suggestions are data-driven and wrap with the resizable chat pane. */
import { useRef, useState, type ComponentType, type ReactElement } from 'react';
import { RotateCcw } from 'lucide-react';

import {
  ORI_STARTER_GROUPS,
  type OriStarterAction,
} from '@/config/agent/ori-empty-state';
import {
  OaAudioFill,
  OaImageFill,
  OaVideoFill,
  type OaIconProps,
} from '@/shared/blocks/icons/oa';

import { OriMascot } from './ori-mascot';

/**
 * chip 左侧的图标。
 *
 * 写成 `Record<category, …>` 而不是「查不到就不画」的函数:配置那边将来加一
 * 类产物(比如 3d)时,这里会**编译期**红,而不是线上安静地出一颗没图标的
 * chip —— 后者没人会发现。
 */
function shuffle(indexes: number[]): number[] {
  const out = [...indexes];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export const CATEGORY_ICON: Record<
  OriStarterAction['category'],
  ComponentType<OaIconProps>
> = {
  video: OaVideoFill,
  image: OaImageFill,
  audio: OaAudioFill,
};

export function OriEmptyState({
  onPick,
}: {
  /** 点了某颗建议 chip。宿主决定拿它做什么(现在是填进输入框、不发送)。 */
  onPick: (action: OriStarterAction) => void;
}): ReactElement {
  /*
   * 首帧**固定第 0 组**。渲染期抽随机数会让服务端与客户端各挑一组:水合时
   * React 只补事件与属性、不重排已有文本,结果是「服务端那组的字」配上
   * 「客户端那组的 onClick」,点一颗 chip 填进去的是另一条 prompt —— 而且只
   * 在首屏、只在刷新后出现,几乎抓不到。换组只发生在用户点了之后。
   */
  const [groupIndex, setGroupIndex] = useState(0);
  const actions = ORI_STARTER_GROUPS[groupIndex]?.actions ?? [];
  /*
   * 打乱后逐组轮,轮完再打乱一轮,且新一轮的第一组不许与当前组相同 ——
   * 随机但**永不原地不动**,连点 N 下也保证每组都露过脸。剩余序列存在 ref 里,
   * 与渲染无关。
   */
  const remainingRef = useRef<number[] | null>(null);
  const takeNextGroup = (current: number): number => {
    const count = ORI_STARTER_GROUPS.length;
    if (count <= 1) return current;
    let remaining = remainingRef.current;
    if (remaining === null) {
      remaining = shuffle(
        Array.from({ length: count }, (_, i) => i).filter((i) => i !== current)
      );
    } else if (remaining.length === 0) {
      remaining = shuffle(Array.from({ length: count }, (_, i) => i));
      if (remaining[0] === current && remaining.length > 1) {
        [remaining[0], remaining[1]] = [remaining[1], remaining[0]];
      }
    }
    const [next = current, ...rest] = remaining;
    remainingRef.current = rest;
    return next;
  };
  /* 只有一组时「More ideas」是颗永远换不出新东西的钮,不如不出。 */
  const canShuffle = ORI_STARTER_GROUPS.length > 1;

  return (
    <div className="flex w-full min-w-0 flex-col items-center gap-7 text-center">
      <div className="flex flex-col items-center gap-4">
        <OriMascot size={60} />
        <h2 className="font-display bg-[linear-gradient(to_right,#fff_68%,rgba(255,255,255,0.45)_98%)] bg-clip-text text-[20px] leading-7 font-semibold tracking-[-0.016px] text-transparent">
          Say it, and it&apos;s made
        </h2>
      </div>
      <ul
        key={groupIndex}
        aria-label="Creation suggestions"
        className="animate-in fade-in flex w-[92%] flex-wrap justify-center gap-2.5 duration-150"
      >
        {actions.map((action) => {
          const Icon = CATEGORY_ICON[action.category];
          return (
            <li key={action.id}>
              <button
                type="button"
                onClick={() => onPick(action)}
                title={action.prompt}
                className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full bg-[linear-gradient(315deg,rgba(214,225,255,0.06)_0%,rgba(214,225,255,0.12)_100%)] pr-4 pl-3.5 text-[12px] leading-4 font-medium tracking-[0.05px] whitespace-nowrap text-[#edeef0] shadow-[inset_0_1px_0_rgba(214,225,255,0.12)] transition-colors hover:bg-white/[0.12]"
              >
                <Icon size={16} className="shrink-0" />
                {action.title}
              </button>
            </li>
          );
        })}
      </ul>
      {canShuffle ? (
        <button
          type="button"
          onClick={() => setGroupIndex(takeNextGroup)}
          className="-mt-3 inline-flex h-8 cursor-pointer items-center gap-1 rounded-full py-2 pr-3 pl-2.5 text-[12px] leading-4 font-medium tracking-[0.05px] text-[#b0b4ba] transition-colors hover:bg-white/[0.06] hover:text-[#edeef0]"
        >
          <RotateCcw size={14} className="shrink-0" />
          More ideas
        </button>
      ) : null}
    </div>
  );
}
