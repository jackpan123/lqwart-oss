'use client';

/**
 * 那颗 ⌄ 展开的面板 —— 每行「标题 + 相对时间」,行尾 ⋮ 给 Rename / Delete,
 * 面板底部一颗白底 New chat,空列表是 "No chats yet."。
 *
 * 分工:列表归切换器自己管(它自己 GET、自己翻页、自己就地改名),但
 * **选中 / 新建 / 删除三个动作只往外报** —— 这三件都要动路由(选中跳
 * /suite/chat/{id}、删掉的正是当前会话就得跳走),那是宿主的事,切换器
 * 不该替它决定。唯独改名留在这里发 PATCH:改的可能是列表里任何一行,而
 * 宿主手上只有当前会话这一条,给不出通用的改名口;改完用 onRenamed 通知
 * 宿主把 header 上的标题跟上(是**通知**,不是请宿主再存一遍)。
 */
import { useEffect, useRef, useState } from 'react';
import {
  CirclePlus,
  Loader2,
  MoreVertical,
  Pencil,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';

import type { OriSessionListItem } from '@/shared/contracts/ori';

interface Envelope<T> {
  success: boolean;
  data?: T;
  error?: { code?: string; message?: string };
}

/** 一页 30 行 —— 与 listOriSessions 的默认 limit 同值;不足一页即到底。 */
const PAGE_SIZE = 30;

const UNTITLED = 'New chat';

/**
 * 换一个 dayjs 进来什么也换不到,还要多背一个包进 Worker 包体(10MB 天花板)。
 * 一周以外改成具体日期 —— 「43 days ago」没人算得出是哪天。
 */
export function sessionAgo(timestamp: number): string {
  const minutes = Math.floor(Math.max(0, Date.now() - timestamp) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} day${days === 1 ? '' : 's'} ago`;
  const when = new Date(timestamp);
  return when.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    /* 跨年了才带年份,否则每行都拖一截没信息量的 "2026"。 */
    year:
      when.getFullYear() === new Date().getFullYear() ? undefined : 'numeric',
  });
}

/** 取一页;失败回 null(**不是空数组** —— 报错和「一条都没有」是两回事)。 */
async function fetchPage(
  before?: number
): Promise<OriSessionListItem[] | null> {
  const query = new URLSearchParams({ limit: String(PAGE_SIZE) });
  if (before !== undefined) query.set('before', String(before));
  try {
    const res = await fetch(`/api/ori/sessions?${query.toString()}`, {
      cache: 'no-store',
    });
    const payload = (await res.json()) as Envelope<{
      sessions: OriSessionListItem[];
    }>;
    if (!payload.success || !payload.data) return null;
    return payload.data.sessions;
  } catch {
    return null;
  }
}

export function OriSessionSwitcher({
  activeId,
  onSelect,
  onDelete,
  onNewChat,
  onClose,
  onRenamed,
  triggerRef,
}: {
  activeId: string | null;
  /** 选中一行 —— 宿主负责跳 /suite/chat/{id}。 */
  onSelect: (id: string) => void;
  /**
   * 删一行 —— **宿主负责发 DELETE**(它还要在删掉当前会话时把人带走)。
   * 切换器只做二次确认 + 本地摘行,不替宿主发请求。
   */
  onDelete: (id: string) => void;
  onNewChat: () => void;
  onClose: () => void;
  /** 改名已落库后的通知:宿主据此同步 header 标题,不要再 PATCH 一遍。 */
  onRenamed?: (id: string, title: string | null) => void;
  /**
   * 展开面板的那颗 ⌄ 钮:它也在面板「外部」,不排除的话按它是「先被外点
   * 关掉、再被 onClick 重开」—— 面板永远关不掉(director-mention-picker
   * 里那段实锤)。合成事件 stopPropagation 拦不住 document 上的原生监听,
   * 只能按 ref 排除。
   */
  triggerRef?: React.RefObject<HTMLElement | null>;
}) {
  const [rows, setRows] = useState<OriSessionListItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [menuAnchor, setMenuAnchor] = useState<{
    left: number;
    top: number;
  } | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [confirmId, setConfirmId] = useState<string | null>(null);

  const rootRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  /* 翻页闸:滚动事件一秒能来几十发,靠 state 挡不住(更新是异步的)。 */
  const pendingRef = useRef(false);
  /*
   * 改名态的**同步**副本。挡「Enter 提交 + 随后的 blur 再提交一遍」只能用
   * ref:onBlur 拿的是上一轮渲染的闭包,那里的 renamingId 还是旧值,拿 state
   * 当哨兵挡不住第二枪(= 两次 PATCH)。
   */
  const renamingRef = useRef<string | null>(null);

  /* 挂载即取第一页 —— 切换器只在面板打开时挂载,「挂载」就是「打开」。 */
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const page = await fetchPage();
      if (cancelled) return;
      if (!page) {
        setFailed(true);
        setHasMore(false);
        return;
      }
      setRows(page);
      setHasMore(page.length >= PAGE_SIZE);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  /* 外点 / Esc 关闭。 */
  useEffect(() => {
    const onDown = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (rootRef.current?.contains(target)) return;
      /* ⋮ 菜单是 fixed 在面板外的(见下面的裁剪注释),不排除=点菜单先关面板。 */
      if (menuRef.current?.contains(target)) return;
      if (triggerRef?.current?.contains(target)) return;
      onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      /*
       * 分层退出:一个 Esc 只收一层,免得关个菜单把整个面板带走。
       * 注意这是**捕获阶段**监听 + stopPropagation —— 改名输入框自己的
       * onKeyDown 收不到 Escape,所以「丢弃改名」也只能写在这。
       */
      if (confirmId !== null) {
        setConfirmId(null);
        return;
      }
      if (menuFor !== null) {
        setMenuFor(null);
        return;
      }
      if (renamingId !== null) {
        renamingRef.current = null;
        setRenamingId(null);
        return;
      }
      onClose();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [onClose, triggerRef, confirmId, menuFor, renamingId]);

  const loadMore = async () => {
    if (pendingRef.current || !hasMore || rows === null) return;
    const last = rows[rows.length - 1];
    if (!last) return;
    pendingRef.current = true;
    setLoadingMore(true);
    const page = await fetchPage(last.lastActivityAt);
    pendingRef.current = false;
    setLoadingMore(false);
    if (!page) {
      /* 翻页失败就停在这:已经取到的行不能因为下一页失败被清掉。 */
      setHasMore(false);
      return;
    }
    setHasMore(page.length >= PAGE_SIZE);
    setRows((prev) => {
      const base = prev ?? [];
      /*
       * 游标是 lastActivityAt 的**严格小于**(models/ori-session.ts 用 lt),
       * 同毫秒的行本来就取不到;这里按 id 再去一次重,防止时间戳并列时把
       * 同一行追加两遍(key 撞了 React 会整段错位)。
       */
      const seen = new Set(base.map((r) => r.id));
      return [...base, ...page.filter((r) => !seen.has(r.id))];
    });
  };

  const commitRename = async (row: OriSessionListItem) => {
    /*
     * Enter 与 blur 会连着来一遍(Enter 里收起输入框 → input 卸载 → onBlur
     * 补一枪),不守卫就是两次 PATCH。用「已经不在改名态」当哨兵(读 ref,
     * 见上面为什么不能读 state)。
     */
    if (renamingRef.current !== row.id) return;
    const next = renameDraft.trim();
    renamingRef.current = null;
    setRenamingId(null);
    const before = row.title;
    if (next === (before ?? '')) return;

    /* 先落到本地,接口失败再翻回去 —— 改名等一个来回才变字太黏。 */
    setRows(
      (prev) =>
        prev?.map((r) =>
          r.id === row.id ? { ...r, title: next || null } : r
        ) ?? prev
    );
    const revert = () =>
      setRows(
        (prev) =>
          prev?.map((r) => (r.id === row.id ? { ...r, title: before } : r)) ??
          prev
      );
    try {
      const res = await fetch(`/api/ori/sessions/${row.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        /* 空串 = 清回自动起名(契约 OriSessionPatchInput 的语义)。 */
        body: JSON.stringify({ title: next }),
      });
      const payload = (await res.json()) as Envelope<{ title: string | null }>;
      if (!payload.success || !payload.data) {
        revert();
        toast.error('Could not rename this chat.');
        return;
      }
      /* 以服务端回的标题为准:清空时它会重新给一个自动名,本地猜不出来。 */
      const saved = payload.data.title ?? null;
      setRows(
        (prev) =>
          prev?.map((r) => (r.id === row.id ? { ...r, title: saved } : r)) ??
          prev
      );
      onRenamed?.(row.id, saved);
    } catch {
      revert();
      toast.error('Could not rename this chat.');
    }
  };

  const confirmRow = rows?.find((r) => r.id === confirmId) ?? null;

  return (
    /*
     * ⚠️ 面板是 absolute,挂在 header 里的相对定位容器上 —— 祖先链上有
     * overflow:hidden 的聊天面板壳,浮层从来是被祖先安静裁掉(这工程栽过
     * 两次,症状是「菜单少几项」而不是报错)。所以:高度必须封顶(max-h)
     * 不许长过面板,行菜单一律走 fixed。
     */
    <div
      ref={rootRef}
      role="dialog"
      aria-label="Chat sessions"
      className="absolute top-full left-1 z-[70] flex max-h-[min(60vh,420px)] w-[344px] flex-col overflow-hidden rounded-[16px] border border-[rgba(214,225,255,0.12)] bg-[#1B1D1F] shadow-[0_9px_32px_rgba(0,0,0,0.45)]"
    >
      {confirmRow ? (
        /*
         * 删除二次确认。不用 window.confirm(仓库明令禁用),也不在 344px 的
         * 浮层里再叠一层浮层 —— 就地把面板换成确认页,不会被自己的滚动
         * 容器裁,窄屏也放得下。
         */
        <div className="flex flex-col gap-[8px] p-[16px]">
          <p className="text-[15px] font-semibold text-[#edeef0]">
            Delete this chat?
          </p>
          <p className="text-[13px] leading-relaxed text-[#b0b4ba]">
            <span className="font-medium text-[#edeef0]">
              {confirmRow.title ?? UNTITLED}
            </span>{' '}
            and its history leave your list. Anything it already made stays in
            your assets.
          </p>
          <div className="mt-[8px] flex justify-end gap-[8px]">
            <button
              type="button"
              onClick={() => setConfirmId(null)}
              className="flex h-9 cursor-pointer items-center rounded-[8px] px-4 text-[13px] font-medium text-[#c8cbd0] transition-colors hover:bg-white/[0.06] hover:text-[#edeef0]"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                const id = confirmRow.id;
                setConfirmId(null);
                setRows((prev) => prev?.filter((r) => r.id !== id) ?? prev);
                onDelete(id);
                /* 删的是当前这条 —— 宿主马上要跳走,面板留着没意义。 */
                if (id === activeId) onClose();
              }}
              className="flex h-9 cursor-pointer items-center rounded-[8px] bg-[#e5484d] px-4 text-[13px] font-semibold text-white transition-opacity hover:opacity-90"
            >
              Delete
            </button>
          </div>
        </div>
      ) : (
        <>
          <div
            onScroll={(event) => {
              const el = event.currentTarget;
              /* 触底前 48px(一行高)就开抓,滚到底才转圈太晚。 */
              if (el.scrollHeight - el.scrollTop - el.clientHeight > 48) return;
              void loadMore();
            }}
            className="scrollbar-hide flex min-h-0 flex-col gap-[2px] overflow-y-auto p-[8px]"
          >
            {rows === null && !failed
              ? Array.from({ length: 6 }, (_, i) => (
                  <div
                    key={`skeleton-${i}`}
                    className="h-[48px] shrink-0 animate-pulse rounded-[12px] bg-white/[0.04]"
                  />
                ))
              : null}

            {failed ? (
              <div className="flex flex-col items-center gap-[8px] px-[8px] py-[24px]">
                {/* 报错 ≠ 空:装成 "No chats yet." 会让人以为会话被删光了。 */}
                <p className="text-[13px] text-[#8a9095]">
                  Couldn&apos;t load your chats.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setFailed(false);
                    setHasMore(true);
                    void (async () => {
                      const page = await fetchPage();
                      if (!page) {
                        setFailed(true);
                        return;
                      }
                      setRows(page);
                      setHasMore(page.length >= PAGE_SIZE);
                    })();
                  }}
                  className="flex h-8 cursor-pointer items-center rounded-[8px] border border-white/[0.12] px-3 text-[13px] font-medium text-[#edeef0] transition-colors hover:bg-white/[0.06]"
                >
                  Try again
                </button>
              </div>
            ) : null}

            {rows !== null && rows.length === 0 && !failed ? (
              <p className="px-[8px] py-[24px] text-center text-[13px] text-[#8a9095]">
                No chats yet.
              </p>
            ) : null}

            {rows?.map((row) => {
              const label = row.title ?? UNTITLED;
              const active = row.id === activeId;
              return (
                <div
                  key={row.id}
                  className={`group relative flex h-[48px] w-full shrink-0 items-center gap-[16px] rounded-[12px] py-[4px] pr-[12px] pl-[8px] transition-colors ${
                    active
                      ? 'bg-white/[0.08] shadow-[inset_0_1px_0_0_rgba(217,237,254,0.15)]'
                      : 'hover:bg-white/[0.04]'
                  }`}
                >
                  {renamingId === row.id ? (
                    <input
                      autoFocus
                      aria-label={`Rename ${label}`}
                      value={renameDraft}
                      maxLength={200}
                      onChange={(e) => setRenameDraft(e.target.value)}
                      onKeyDown={(e) => {
                        /* IME 选字回车不是提交(中文输入法实锤,composer 同款)。 */
                        if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                          void commitRename(row);
                        }
                        /* Escape 在上面的捕获监听里收(它会 stopPropagation)。 */
                      }}
                      onBlur={() => void commitRename(row)}
                      className="min-w-0 flex-1 rounded-[8px] border border-white/20 bg-black/40 px-2 py-1.5 text-[14px] font-semibold text-[#edeef0] outline-none"
                    />
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        onSelect(row.id);
                        onClose();
                      }}
                      className="flex min-w-0 flex-1 cursor-pointer flex-col items-start text-left"
                    >
                      <span
                        className={`w-full truncate text-[14px] leading-5 font-semibold tracking-[-0.03px] ${
                          row.title ? 'text-[#edeef0]' : 'text-[#b0b4ba]'
                        }`}
                      >
                        {label}
                      </span>
                      <span className="w-full truncate py-[2px] text-[12px] leading-4 font-medium tracking-[0.05px] text-[#8a9095]">
                        {sessionAgo(row.lastActivityAt)}
                      </span>
                    </button>
                  )}

                  {renamingId === row.id ? null : (
                    /*
                     * 触摸屏上根本点不到,改名/删除就等于没有。
                     */
                    <button
                      type="button"
                      aria-label={`More options for ${label}`}
                      aria-expanded={menuFor === row.id}
                      onClick={(event) => {
                        /*
                         * 行列表是 overflow-y-auto:absolute 菜单会被它裁掉
                         * (浮层被祖先裁的第 N 次)。量锚点走 fixed。
                         */
                        const rect =
                          event.currentTarget.getBoundingClientRect();
                        const below = rect.bottom + 4;
                        setMenuAnchor({
                          left: Math.max(
                            8,
                            Math.min(rect.right - 224, window.innerWidth - 232)
                          ),
                          /* 下面放不下就翻上去(菜单高约 82px)。 */
                          top:
                            below + 96 > window.innerHeight
                              ? rect.top - 86
                              : below,
                        });
                        setMenuFor((v) => (v === row.id ? null : row.id));
                      }}
                      className={`flex size-[32px] shrink-0 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-white/[0.1] hover:text-[#edeef0] ${
                        menuFor === row.id
                          ? 'bg-white/[0.1] text-[#edeef0]'
                          : 'text-[#8a9095] group-hover:text-[#b0b4ba]'
                      }`}
                    >
                      <MoreVertical size={18} />
                    </button>
                  )}

                  {menuFor === row.id && menuAnchor ? (
                    <div
                      ref={menuRef}
                      role="menu"
                      style={{ left: menuAnchor.left, top: menuAnchor.top }}
                      className="fixed z-[80] w-[224px] rounded-[12px] border border-[rgba(214,225,255,0.12)] bg-[#232426] p-[8px] shadow-[0_9px_32px_rgba(0,0,0,0.45)]"
                    >
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setMenuFor(null);
                          setRenameDraft(row.title ?? '');
                          renamingRef.current = row.id;
                          setRenamingId(row.id);
                        }}
                        className="flex w-full cursor-pointer items-center gap-[10px] rounded-[8px] p-[8px] text-left text-[13px] font-medium text-[#edeef0] transition-colors hover:bg-white/[0.06]"
                      >
                        <Pencil size={16} />
                        Rename
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setMenuFor(null);
                          setConfirmId(row.id);
                        }}
                        className="mt-[2px] flex w-full cursor-pointer items-center gap-[10px] rounded-[8px] p-[8px] text-left text-[13px] font-medium text-[#ff7a8a] transition-colors hover:bg-[#ff7a8a]/[0.12]"
                      >
                        <Trash2 size={16} />
                        Delete
                      </button>
                    </div>
                  ) : null}
                </div>
              );
            })}

            {loadingMore ? (
              <p className="flex items-center justify-center gap-2 py-[10px] text-[12px] text-[#8a9095]">
                <Loader2 size={12} className="animate-spin" />
                Loading…
              </p>
            ) : null}
          </div>

          <div className="shrink-0 p-[8px] pt-0">
            <button
              type="button"
              onClick={() => {
                onNewChat();
                onClose();
              }}
              className="flex h-[48px] w-full cursor-pointer items-center justify-center gap-[6px] rounded-[12px] bg-white text-[15px] leading-6 font-bold tracking-[-0.08px] text-black shadow-[inset_0_1px_0_0_rgba(255,255,255,0.3),inset_0_-4px_0_0_rgba(0,0,0,0.3)] transition-opacity hover:opacity-[0.88] active:opacity-[0.82]"
            >
              <CirclePlus size={24} />
              New chat
            </button>
          </div>
        </>
      )}
    </div>
  );
}
