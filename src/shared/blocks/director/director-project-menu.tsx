'use client';

/**
 * - 宽屏(`md:block`):封面右上角一颗 hover 才显形的 ⋮,点开是浮动下拉菜单。
 * - 窄屏(`md:hidden`):标题行右侧一颗 18px 的 ⋮,点开是**全宽底部抽屉**。
 *   (`aria-label="More options"`)但形态完全不同。
 *
 * 1920 视口的快照里两颗**同时存在**(`More options` 计数 = 真项目卡数 × 2),
 * 靠 `md:` 断点各自显隐。所以「⋮ 打开的是底部抽屉」与「⋮ 打开的是下拉菜单」
 * 都对,只是各说了一半。这里两条都做。
 *
 * 为什么直接用 Radix 原语而不是 `components/ui/dropdown-menu`:那层 shadcn
 * 封装的基类里带着 `rounded-md p-1 text-sm focus:bg-accent` 一整套自己的皮,
 * 属性的两套值,靠 cn 覆盖只能覆盖一半(`focus:` 与 `data-[highlighted]:`
 * 是两个不同变体,两条都会命中,谁赢看 CSS 顺序)。抽屉同理:`ui/sheet` 会
 */
import { useState } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import * as DropdownMenuPrimitive from '@radix-ui/react-dropdown-menu';

import { DirectorProjectCover } from './director-project-cover';
import { UNTITLED_PROJECT } from './director-project-meta';
import {
  IconClose,
  IconCloseCircleFill,
  IconEdit,
  IconMore,
  IconTrash,
} from './director-project-icons';

export type DirectorProjectMenuAction = 'rename' | 'delete';

const OVERLAY_SURFACE =
  'border border-[rgba(214,225,255,0.12)] bg-[#1b1d1f]';

const MENU_ITEM_BASE =
  'flex w-full cursor-pointer items-center gap-[10px] rounded-[8px] p-[8px] text-[14px] leading-[20px] font-medium outline-none transition-colors';

/** 宽屏:封面右上角的 ⋮ 下拉菜单。 */
export function DirectorProjectCardMenu({
  onAction,
}: {
  onAction: (action: DirectorProjectMenuAction) => void;
}) {
  return (
    <DropdownMenuPrimitive.Root modal={false}>
      <DropdownMenuPrimitive.Trigger
        type="button"
        aria-label="More options"
        /*
         * 卡本体是 <Link>:不拦住这一下,点 ⋮ 会连带跳进编辑器。
         * preventDefault 拦导航,stopPropagation 拦卡片自己的 onClick。
         */
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
        }}
        className="flex size-8 cursor-pointer items-center justify-center rounded-[8px] bg-[rgba(0,0,0,0.5)] text-white shadow-[0px_2px_4px_0px_rgba(0,0,0,0.15)] backdrop-blur-[6px] transition-colors hover:bg-[rgba(0,0,0,0.5)] active:bg-[rgba(0,0,0,0.5)]"
      >
        <IconMore className="size-4" />
      </DropdownMenuPrimitive.Trigger>
      <DropdownMenuPrimitive.Portal>
        <DropdownMenuPrimitive.Content
          align="end"
          sideOffset={4}
          onCloseAutoFocus={(event) => event.preventDefault()}
          onClick={(event) => event.stopPropagation()}
          className={`z-[65] w-[224px] rounded-[12px] p-0 shadow-[0px_9px_32px_0px_rgba(0,0,0,0.45)] data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 ${OVERLAY_SURFACE}`}
        >
          <DropdownMenuPrimitive.Group className="flex w-full flex-col gap-[2px] p-[8px]">
            <DropdownMenuPrimitive.Item
              /*
               * 焦点还给 trigger,同一 tick 里就把标题切成 input 的话,
               * autoFocus 抢到的焦点马上被还焦点这一步抢走 —— 表现是
               * 「点了 Rename,输入框闪一下就失焦提交」。
               */
              onSelect={() => window.setTimeout(() => onAction('rename'), 0)}
              className={`${MENU_ITEM_BASE} text-white data-[highlighted]:bg-white/[0.08]`}
            >
              <IconEdit className="size-[16px]" />
              <span className="flex-1 text-left">Rename</span>
            </DropdownMenuPrimitive.Item>
            <DropdownMenuPrimitive.Item
              onSelect={() => onAction('delete')}
              className={`${MENU_ITEM_BASE} text-[#ff6b81] data-[highlighted]:bg-[rgba(255,107,129,0.12)]`}
            >
              <IconTrash className="size-[16px]" />
              <span className="flex-1 text-left">Delete</span>
            </DropdownMenuPrimitive.Item>
          </DropdownMenuPrimitive.Group>
        </DropdownMenuPrimitive.Content>
      </DropdownMenuPrimitive.Portal>
    </DropdownMenuPrimitive.Root>
  );
}

const SHEET_CONTENT =
  'fixed inset-x-0 bottom-0 z-[65] flex flex-col gap-[16px] rounded-t-[20px] border-t border-[rgba(214,225,255,0.12)] bg-[#1b1d1f] px-[16px] pt-[16px] pb-[max(16px,env(safe-area-inset-bottom))] shadow-[0px_-9px_32px_0px_rgba(0,0,0,0.45)] outline-none data-[state=closed]:animate-out data-[state=closed]:slide-out-to-bottom data-[state=open]:animate-in data-[state=open]:slide-in-from-bottom';

const SHEET_CLOSE_BUTTON =
  'flex size-[32px] shrink-0 cursor-pointer items-center justify-center rounded-full text-[#b0b4ba] transition-colors hover:bg-white/[0.06]';

/** 窄屏:标题行右侧的 ⋮ + 全宽底部抽屉(菜单视图 ⇄ 改名子视图)。 */
export function DirectorProjectSheet({
  title,
  meta,
  coverUrl,
  onRenameSubmit,
  onDelete,
}: {
  title: string;
  meta?: string;
  coverUrl: string | null;
  onRenameSubmit: (next: string) => void;
  onDelete: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<'menu' | 'rename'>('menu');
  const [draft, setDraft] = useState(title);

  const change = (next: boolean) => {
    setOpen(next);
    // 每次重开都回到菜单视图并重置草稿 —— 上次没提交的半截名字不留到下次。
    if (next) {
      setView('menu');
      setDraft(title);
    }
  };

  const submit = () => {
    const next = draft.trim();
    if (next && next !== title) onRenameSubmit(next);
    setOpen(false);
  };

  return (
    <DialogPrimitive.Root open={open} onOpenChange={change}>
      <button
        type="button"
        aria-label="More options"
        aria-haspopup="dialog"
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          change(true);
        }}
        className="flex size-[18px] shrink-0 cursor-pointer items-center justify-center text-[#b0b4ba] transition-colors hover:text-white"
      >
        <IconMore className="size-[18px]" />
      </button>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-[65] bg-black/60 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <DialogPrimitive.Content
          onClick={(event) => event.stopPropagation()}
          onOpenAutoFocus={(event) => event.preventDefault()}
          className={SHEET_CONTENT}
        >
          {view === 'menu' ? (
            <>
              <div className="flex items-center gap-[12px]">
                <div
                  data-notranslate="true"
                  className="relative size-[44px] shrink-0 overflow-hidden rounded-[10px] border border-solid border-white/10"
                >
                  <DirectorProjectCover
                    url={coverUrl}
                    alt=""
                    width={128}
                    sizes="44px"
                  />
                </div>
                <div className="flex min-w-0 flex-1 flex-col">
                  <DialogPrimitive.Title
                    data-notranslate={title ? '' : undefined}
                    className="truncate text-[15px] leading-[20px] font-semibold text-white"
                  >
                    {title || UNTITLED_PROJECT}
                  </DialogPrimitive.Title>
                  {meta ? (
                    <p className="truncate text-[12px] leading-[16px] text-[#8a9095]">
                      {meta}
                    </p>
                  ) : null}
                </div>
                <DialogPrimitive.Close asChild>
                  <button
                    type="button"
                    aria-label="Close"
                    className={SHEET_CLOSE_BUTTON}
                  >
                    <IconClose className="size-[18px]" />
                  </button>
                </DialogPrimitive.Close>
              </div>
              <div className="flex flex-col gap-[2px]">
                <button
                  type="button"
                  onClick={() => {
                    setDraft(title);
                    setView('rename');
                  }}
                  className="flex w-full cursor-pointer items-center gap-[10px] rounded-[8px] p-[12px] text-white transition-colors hover:bg-white/[0.08]"
                >
                  <IconEdit className="size-[18px]" />
                  <span className="flex-1 text-left text-[15px] leading-[20px] font-medium">
                    Rename
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onDelete();
                  }}
                  className="flex w-full cursor-pointer items-center gap-[10px] rounded-[8px] p-[12px] text-[#ff6b81] transition-colors hover:bg-[rgba(255,107,129,0.12)]"
                >
                  <IconTrash className="size-[18px]" />
                  <span className="flex-1 text-left text-[15px] leading-[20px] font-medium">
                    Delete
                  </span>
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="flex items-center justify-between">
                <DialogPrimitive.Title className="text-[16px] leading-[24px] font-semibold text-white">
                  Rename
                </DialogPrimitive.Title>
                <DialogPrimitive.Close asChild>
                  <button
                    type="button"
                    aria-label="Close"
                    className={SHEET_CLOSE_BUTTON}
                  >
                    <IconClose className="size-[18px]" />
                  </button>
                </DialogPrimitive.Close>
              </div>
              <div className="flex items-center gap-[8px] rounded-[12px] bg-white/[0.06] px-[14px] py-[12px]">
                <input
                  type="text"
                  value={draft}
                  maxLength={200}
                  autoFocus
                  placeholder={UNTITLED_PROJECT}
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={(event) => {
                    // IME 选字回车不是提交(本仓既有纪律,见项目切换器)。
                    if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                      event.preventDefault();
                      submit();
                    }
                  }}
                  className="min-w-0 flex-1 bg-transparent text-[15px] leading-[20px] text-white outline-none placeholder:text-[#8a9095]"
                />
                {draft ? (
                  <button
                    type="button"
                    aria-label="Clear"
                    onClick={() => setDraft('')}
                    className="flex shrink-0 cursor-pointer items-center justify-center text-[#6b7076] transition-colors hover:text-[#b0b4ba]"
                  >
                    <IconCloseCircleFill className="size-[18px]" />
                  </button>
                ) : null}
              </div>
              <button
                type="button"
                disabled={!draft.trim()}
                onClick={submit}
                className="flex h-12 w-full cursor-pointer items-center justify-center rounded-full bg-[#fb23c2] text-[15px] font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Confirm
              </button>
            </>
          )}
          {/*
            抽屉的可访问描述:两个视图都只有标题没有描述,显式置空是 Radix
            给的逃生口(否则控制台刷 Missing Description 告警)。
          */}
          <DialogPrimitive.Description className="sr-only">
            Rename or delete this Director project
          </DialogPrimitive.Description>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
