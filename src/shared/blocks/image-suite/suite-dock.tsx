'use client';

import { useCallback, useEffect } from 'react';

import { usePathname, useRouter } from '@/core/i18n/navigation';
import { OaDesignTools, OaDockChat } from '@/shared/blocks/icons/oa';

import {
  rememberCreationSurface,
  resolveToolsPath,
  type SuiteDomain,
} from './suite-surface-memory';

export type DockKey = 'chat' | SuiteDomain;

/**
 * 底部坞:`Chat | Tools` 两枚大药丸 —— **全 suite 通用**(聊天页 + 五域 hub +
 * 各工作台)。
 *
 * 2026-09-04 #435 只给聊天页换了两枚药丸,别的面留着六格坞,因为当时没核实
 * /suite/audio 三个 hub 与 /suite/create-image 工具页,底部**都是**这对药丸
 * (ori-chat-dock.tsx)并回来删掉。域之间的切换搬去了左栏顶部的分段导航
 * (suite-domain-nav.tsx)。
 *
 * ```
 * footer  flex h-14 w-full gap-2 p-2 · 透明底            (698×56)
 *   ├ Chat   button h-10 flex-1 rounded-full px-3 py-2.5 gap-1.5 · 12px/700 (337×40)
 *   │        选中:底 rgba(255,255,255,.95) 黑字;未选:透明 #b0b4ba,hover .08
 *   │        内层 span relative → NEW 徽标 absolute left-full top-[-14px] ml-1
 *   │        34×16 · #bfff40 · 9px/800 黑字 · r8 · 内距 2/5 · 顶 1px 内高光
 *   └ Tools  同形;图标 designtools(笔 + 尺,不是四角星)
 * ```
 *
 * justify-center gap-1.5 rounded-full px-3 py-2.5 text-xs font-bold leading-4
 * tracking-[0.05px] transition-colors`;两枚都是 `<button type="button">`
 * 带 aria-label / aria-current。
 *
 * - 点 Chat:不在聊天页 → 去 `/suite/chat`;已在 → 什么都不做。
 * - 点 Tools:已在创作面 → 什么都不做;在聊天页 → **回到切走前的创作面**
 *   (哪个域、哪个工具),冷加载没有记忆时去 `/suite/video`。记忆的写入也在
 *   这只组件里(它渲染在每一个创作面上),见 suite-surface-memory.ts。
 *   「选中项渲染成 div」不同,那是当年规格没写点击行为时的保守补法,现在
 *   源码看到了:选中项 onClick 早返回。
 *
 * 徽标里的 `rounded-[8px]` 不写 `rounded-lg`:本仓 `rounded-lg` = 12px,
 */
const PILL_BASE =
  'relative flex h-10 min-w-0 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full px-3 py-2.5 text-[12px] leading-[16px] font-bold tracking-[0.05px] transition-colors';
const PILL_ACTIVE = 'bg-[rgba(255,255,255,0.95)] text-black';
const PILL_IDLE = 'text-[#b0b4ba] hover:bg-[rgba(221,234,248,0.08)]';

function DockPill({
  label,
  slot,
  isActive,
  onClick,
  children,
}: {
  label: string;
  slot: 'chat' | 'tools';
  isActive: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-current={isActive ? 'page' : undefined}
      data-slot={slot}
      onClick={onClick}
      className={`${PILL_BASE} ${isActive ? PILL_ACTIVE : PILL_IDLE}`}
    >
      {children}
    </button>
  );
}

export function SuiteDock({ active = 'image' }: { active?: DockKey }) {
  const router = useRouter();
  const pathname = usePathname();
  const onChat = active === 'chat';

  // 创作面挂载 / 换路由时记下自己:聊天页的 Tools 药丸靠这份记忆找回来。
  useEffect(() => {
    if (onChat) return;
    rememberCreationSurface(active, pathname);
  }, [active, onChat, pathname]);

  const openChat = useCallback(() => {
    if (onChat) return;
    router.push('/suite/chat');
  }, [onChat, router]);

  const openTools = useCallback(() => {
    if (!onChat) return;
    // 去处在点击那一刻才读:sessionStorage 渲染期读不到(SSR),而且同一个
    // 聊天页停着的时候别的标签页可能刚更新过记忆。
    router.push(resolveToolsPath());
  }, [onChat, router]);

  return (
    <div className="w-full shrink-0">
      <footer
        aria-label="Chat or Tools"
        data-slot="suite-dock"
        className="flex h-14 w-full shrink-0 items-center gap-2 p-2"
      >
        <DockPill label="Chat" slot="chat" isActive={onChat} onClick={openChat}>
          {/* relative 在这层:NEW 徽标锚在「图标 + 文字」这个盒子的右上,*/}
          <span className="relative flex items-center gap-1.5">
            <OaDockChat size={20} className="shrink-0" />
            <span>Chat</span>
            <span className="absolute top-[-14px] left-full ml-1 flex h-4 w-[34px] items-center justify-center rounded-[8px] bg-[#bfff40] px-[5px] py-[2px] text-[9px] leading-none font-extrabold tracking-[-0.3px] text-black shadow-[inset_0px_1px_0px_0px_rgba(255,255,255,0.2)]">
              NEW
            </span>
          </span>
        </DockPill>
        <DockPill
          label="Tools"
          slot="tools"
          isActive={!onChat}
          onClick={openTools}
        >
          <OaDesignTools size={20} className="shrink-0" />
          <span>Tools</span>
        </DockPill>
      </footer>
    </div>
  );
}
