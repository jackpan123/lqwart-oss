'use client';

/**
 * 左边「可改名的标题 + ⌄ 会话切换器」,右边一颗 New chat。
 *
 * hover 才浮出输入框底、focus 才有编辑感 —— 所以它一直是个 input,不是
 * 「点一下变输入框」。宽度靠一个 invisible 的同字号 span 撑(input 绝对
 * 定位盖在上面),这样 ⌄ 永远贴着标题末尾走,而不是钉在一格死宽度上。
 */
import { useEffect, useRef, useState } from 'react';
import { ChevronDown, MessageSquarePlus } from 'lucide-react';

import { OriSessionSwitcher } from './ori-session-switcher';

const UNTITLED = 'New chat';

export function OriChatHeader({
  sessionId,
  title,
  onRename,
  onNewChat,
  onSelectSession,
  onDeleteSession,
}: {
  sessionId: string | null;
  title: string | null;
  /** 失焦或回车时提交;传空串 = 清回自动起名。 */
  onRename: (next: string) => void;
  onNewChat: () => void;
  onSelectSession: (id: string) => void;
  /** 宿主负责发 DELETE —— 删掉的是当前会话时还要把人带走。 */
  onDeleteSession: (id: string) => void;
}) {
  const [value, setValue] = useState(title ?? '');
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  /* 用户是否正在敲 —— 用 ref 是为了让下面的同步 effect 不跟着它重跑。 */
  const editingRef = useRef(false);
  /* 上一次「从外面看到的」标题,用来分辨 prop 是真变了还是只是重渲染。 */
  const lastTitleRef = useRef(title);

  /** 没有会话就没有可改的名 —— 让它保持标题的样子,但不接受编辑。 */
  const editable = sessionId !== null;

  /* 换了会话 = 换了一件东西在改,草稿一律作废(不然 A 的半截名会盖在 B 上)。 */
  useEffect(() => {
    editingRef.current = false;
    lastTitleRef.current = title;
    setValue(title ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);

  useEffect(() => {
    /*
     * 只在标题**真的从外面变了**的时候同步(agent 发完第一条会自动起名)。
     * 比无脑跟 prop 多两道保险:
     * 1. 用户正在敲的时候不许被自动起名冲掉;
     * 2. 刚提交完、prop 还没回来那一瞬,这里不会拿旧 title 把新字盖回去
     *    ——「改完闪一下又变回旧名」就是这么来的。
     */
    if (lastTitleRef.current === title) return;
    lastTitleRef.current = title;
    if (editingRef.current) return;
    setValue(title ?? '');
  }, [title]);

  /** 提交改名。Enter 与随后的 blur 会连着来两遍,用编辑态当哨兵挡第二遍。 */
  const commit = () => {
    if (!editingRef.current) return;
    editingRef.current = false;
    const next = value.trim();
    setValue(next);
    /*
     * 比的是「我们认为库里存着什么」而不是 title prop:切换器刚就地改过名
     * 时 prop 还是旧值,拿它比会白发一次 PATCH。没改就别打接口 —— 点一下
     * 标题又点走不该产生请求。
     */
    if (next === (lastTitleRef.current ?? '')) return;
    lastTitleRef.current = next || null;
    onRename(next);
  };

  /** Escape:丢弃改动,恢复到库里那份。先关编辑态,blur 补的那枪就空转了。 */
  const discard = () => {
    editingRef.current = false;
    setValue(lastTitleRef.current ?? '');
    inputRef.current?.blur();
  };

  return (
    <header className="relative flex h-12 shrink-0 items-center gap-2 border-b border-white/[0.06] px-3">
      <div className="flex min-w-0 flex-1 items-center">
        <div className="group flex h-8 min-w-0 items-center gap-[4px] hover:gap-px">
          <div className="relative inline-flex h-8 max-w-full min-w-0 items-center">
            {/*
             * 撑宽度用的影子文本:和 input 同字号同内边距,input 绝对定位
             * 盖在它上面。没有它 input 就是一格死宽度,短标题后面拖一条空白、
             * 长标题又挤不下 —— ⌄ 贴不住标题末尾。
             */}
            <span
              aria-hidden
              className="invisible block max-w-full truncate pr-0 pl-[8px] text-[14px] leading-5 font-semibold tracking-[-0.03px] group-hover:pr-[8px]"
            >
              {value || UNTITLED}
            </span>
            <input
              ref={inputRef}
              aria-label="Session title"
              value={value}
              placeholder={UNTITLED}
              readOnly={!editable}
              maxLength={200}
              onChange={(e) => setValue(e.target.value)}
              onFocus={() => {
                if (editable) editingRef.current = true;
              }}
              onBlur={commit}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  /* IME 选字回车不是提交(中文输入法实锤,composer 同款)。 */
                  e.preventDefault();
                  commit();
                  inputRef.current?.blur();
                }
                if (e.key === 'Escape') {
                  e.preventDefault();
                  discard();
                }
              }}
              className={`absolute inset-0 min-w-[1ch] truncate rounded-l-[8px] border-b border-transparent bg-transparent pr-0 pl-[8px] text-left text-[14px] leading-5 font-semibold tracking-[-0.03px] text-[#edeef0] outline-none group-hover:bg-white/[0.06] group-hover:pr-[8px] group-hover:shadow-[inset_0_1px_0_0_rgba(217,237,254,0.15)] placeholder:text-[#8a9095] ${
                editable
                  ? 'focus:border-white/25 focus:bg-white/[0.06]'
                  : 'cursor-default'
              }`}
            />
          </div>

          <button
            ref={triggerRef}
            type="button"
            aria-label="Open session switcher"
            aria-haspopup="dialog"
            aria-expanded={switcherOpen}
            onClick={() => setSwitcherOpen((v) => !v)}
            className="flex size-8 shrink-0 cursor-pointer items-center justify-start rounded-r-[8px] text-[#edeef0] outline-none group-hover:justify-center group-hover:bg-white/[0.06] group-hover:shadow-[inset_0_1px_0_0_rgba(217,237,254,0.15)]"
          >
            <ChevronDown size={14} className="shrink-0" />
          </button>
        </div>
      </div>

      <button
        type="button"
        aria-label="New chat"
        title="New chat"
        onClick={onNewChat}
        className="flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-[10px] text-[#b0b4ba] transition-colors hover:bg-white/[0.06] hover:text-[#edeef0]"
      >
        <MessageSquarePlus size={16} />
      </button>

      {/*
       * 切换器挂在 header 上(header 是它的相对定位祖先):`top-full left-1`
       * 祖先安静裁掉在这工程栽过两次 —— 面板自己封了高度,别再往外扩。
       */}
      {switcherOpen ? (
        <OriSessionSwitcher
          activeId={sessionId}
          onSelect={onSelectSession}
          onDelete={onDeleteSession}
          onNewChat={onNewChat}
          onClose={() => setSwitcherOpen(false)}
          onRenamed={(id, next) => {
            /* 切换器已经把它存进库了,这里只是把顶栏的字跟上,别再 PATCH。 */
            if (id !== sessionId) return;
            lastTitleRef.current = next;
            if (!editingRef.current) setValue(next ?? '');
          }}
          triggerRef={triggerRef}
        />
      ) : null}
    </header>
  );
}
