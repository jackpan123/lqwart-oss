'use client';

import { useId, type ReactNode } from 'react';
import { Clock, FolderPlus, Info, Upload } from 'lucide-react';

import { OaDockChat, OaGrid } from '@/shared/blocks/icons/oa';
import type { AssetLibraryScope } from '@/shared/contracts/asset-library';

import {
  AssetAnchoredPopover,
  type AssetPopoverAnchor,
} from './asset-anchored-popover';
import { handleMenuArrowKeys } from './asset-collection-picker';

/**
 * ```
 * ▣ Unsorted        ⓘ   ← 当前选中;ⓘ: "All generated assets not placed in a folder"
 * ◷ All Creations
 * ▣ Upload
 * ▣ Current chat   NEW   ← 徽标只在用户从未点开过它时出现
 * ──────────────────
 * ▣ Create New Folder
 * ```
 *
 * ## 这个胶囊与它右边三个**不是同一类控件**
 *
 * 这是最容易实现错的一点:`Labels` / `Folders` /
 * `Templates` 点了是**换整个面板的视图**,而这一个点开是菜单、切的是**数据范围**。
 * 所以它出的是 `scope`(直接进 `AssetLibraryFilter`),不是 view。
 *
 * ## `AssetScopeValue` 四个值:unsorted / all / upload / chat
 *
 * `Upload` 曾长期渲染但禁用(没有上传入口,CHECK 也表达不了「用户上传」);
 * 0018 迁移给 source 词表加了 'upload',写面(POST /api/assets/upload)与
 * 读面谓词一并接通,这一格从占位转正 —— 选中即切到「只看我的上传件」。
 * `chat`(Current chat)= 只看**当前聊天会话**里生成的产物;它在**所有**右栏
 * 直接渲染「No chat open」空态而不发请求。
 * `folder` 仍不在可选值里:钻进文件夹走集合卡片那条路,不经这个菜单。
 *
 * `AssetScopeValue` 用 `Extract<AssetLibraryScope, …>` 从契约里挖,而不是自己
 * 重写一个字面量联合:契约那边哪天把 `unsorted` 改了名,这里当场 tsc 红,而不是
 * 安静地发出一个服务端不认识的 scope(那会 400,表现为「切了范围就整页报错」)。
 *
 * ## `Create New Folder` 只交出意图
 *
 * 它要开的是 Radix Dialog(portal 到 body),而托着本菜单的 `AssetAnchoredPopover`
 * 是「点浮层外部就关」的 —— 弹窗一开,用户在弹窗里的第一次点击就落在浮层外部,
 * 浮层关闭,挂在浮层里的弹窗跟着被卸载。所以由装配层先收菜单、再开弹窗
 * (与 `asset-collection-picker.tsx` 的 `onCreateNew` 同一条理由)。
 */

/** 可选的范围。`folder` 不在内 —— 理由见文件头注。 */
export type AssetScopeValue = Extract<
  AssetLibraryScope,
  'unsorted' | 'all' | 'upload' | 'chat'
>;

/** 胶囊上显示的当前范围名。工具条与菜单共用这一份,不各写各的。 */
export const ASSET_SCOPE_LABEL: Record<AssetScopeValue, string> = {
  unsorted: 'Unsorted',
  all: 'All Creations',
  upload: 'Upload',
  chat: 'Current chat',
};

/** ⓘ 的原文(实测)。 */
const UNSORTED_HINT = 'All generated assets not placed in a folder';

export interface AssetScopeMenuProps {
  /** `Unsorted ⌄` 胶囊本身;浮层是 fixed 的,必须有锚点元素。 */
  anchor: AssetPopoverAnchor;
  onClose: () => void;
  value: AssetScopeValue;
  /** 选中即换数据范围。收菜单由装配层做(它才知道要不要顺手清别的维度)。 */
  onSelect: (scope: AssetScopeValue) => void;
  onCreateFolder: () => void;
  /**
   * `Current chat` 行尾的 NEW 徽标。判据(localStorage 的 opened 标记)由装配层
   * 读 —— 键里带用户 id,菜单自己拿不到;不传 = 不出徽标。
   */
  chatScopeNew?: boolean;
}

export function AssetScopeMenu({
  anchor,
  onClose,
  value,
  onSelect,
  onCreateFolder,
  chatScopeNew = false,
}: AssetScopeMenuProps) {
  const hintId = useId();

  return (
    <AssetAnchoredPopover
      anchor={anchor}
      onClose={onClose}
      testId="asset-lib-scope-menu"
      side="bottom"
      // 胶囊在工具条最左,朝左对齐才不会把菜单甩到面板中间去。
      align="start"
      role="menu"
      ariaLabel="Asset scope"
      /*
       * 181 宽、r16、border rgba(214,225,255,.12)、bg rgb(27,29,31)、p-2;
       * rounded-2xl 是 20px(#414 同坑)。
       */
      className="w-[181px] rounded-[16px] border-[rgba(214,225,255,0.12)] bg-[#1b1d1f] p-2"
    >
      {/* 上下键漫游挂在容器上(与卡片菜单、集合选择器物理同一个函数)。 */}
      <div onKeyDown={handleMenuArrowKeys} className="flex flex-col">
        <ScopeItem
          testId="asset-lib-scope-option-unsorted"
          icon={<OaGrid size={16} />}
          label={ASSET_SCOPE_LABEL.unsorted}
          checked={value === 'unsorted'}
          onClick={() => onSelect('unsorted')}
          /*
           * 名字被 `aria-label` 钉成 `Unsorted`,解释走 `aria-describedby`:
           * 把那句话直接塞进按钮内容会让可访问名变成
           * 「Unsorted All generated assets not placed in a folder」——
           * 按名字找这一项的断言与读屏的逐项朗读会一起变得很难用。
           */
          ariaLabel={ASSET_SCOPE_LABEL.unsorted}
          describedBy={hintId}
          trailing={
            <>
              {/*
                `title` 挂在这层 span 上而不是图标上:`title` 是 HTML 的全局属性,
                浏览器不会为 `<svg title="…">` 弹原生 tooltip(SVG 那边的 tooltip
                是 `<title>` 子元素)。挂错地方的表现是「ⓘ 在,悬停什么都不出来」。
              */}
              <span
                aria-hidden="true"
                title={UNSORTED_HINT}
                className="flex shrink-0 items-center text-[#696e77]"
              >
                <Info size={14} />
              </span>
              {/* 读屏拿这段做描述(aria-describedby);鼠标用户拿上面那个 title。 */}
              <span id={hintId} className="sr-only">
                {UNSORTED_HINT}
              </span>
            </>
          }
        />
        <ScopeItem
          testId="asset-lib-scope-option-all"
          icon={<Clock size={16} />}
          label={ASSET_SCOPE_LABEL.all}
          checked={value === 'all'}
          onClick={() => onSelect('all')}
        />
        <ScopeItem
          testId="asset-lib-scope-option-upload"
          icon={<Upload size={16} />}
          label={ASSET_SCOPE_LABEL.upload}
          checked={value === 'upload'}
          onClick={() => onSelect('upload')}
        />
        <ScopeItem
          testId="asset-lib-scope-option-chat"
          // 与 dock 第六格 / 侧栏 CHAT 组同一颗图标:胶囊、菜单、dock 三处指的
          // 是同一个东西,换一颗别的聊天图标用户会以为是另一个功能。
          icon={<OaDockChat size={16} />}
          label={ASSET_SCOPE_LABEL.chat}
          checked={value === 'chat'}
          onClick={() => onSelect('chat')}
          trailing={
            chatScopeNew ? (
              <span
                data-testid="asset-lib-scope-chat-new"
                className="rounded-full bg-[#bfff40] px-1.5 py-0.5 text-[9px] leading-none font-extrabold text-black shadow-[inset_0_1px_0_rgba(255,255,255,0.2)]"
              >
                NEW
              </span>
            ) : undefined
          }
        />
        <div
          role="separator"
          aria-orientation="horizontal"
          className="my-1 h-px bg-white/[0.06]"
        />
        <ScopeItem
          testId="asset-lib-scope-option-new-folder"
          icon={<FolderPlus size={16} />}
          label="Create New Folder"
          // 它是动作不是范围:`menuitem` 没有选中态,别让它长得像第四个可选范围。
          onClick={onCreateFolder}
        />
      </div>
    </AssetAnchoredPopover>
  );
}

/**
 * 一行菜单项。给了 `checked` 就是 `menuitemradio`(范围三选一),没给就是
 * 普通 `menuitem`(`Create New Folder`)—— 两者的 role 必须分开,否则读屏会把
 * 「新建文件夹」念成一个未选中的范围选项。
 */
function ScopeItem({
  testId,
  icon,
  label,
  checked,
  disabled = false,
  title,
  ariaLabel,
  describedBy,
  trailing,
  onClick,
}: {
  testId: string;
  icon: ReactNode;
  label: string;
  /** 给了才是单选项。 */
  checked?: boolean;
  disabled?: boolean;
  title?: string;
  ariaLabel?: string;
  describedBy?: string;
  /** 尾部附件(Unsorted 的 ⓘ、Current chat 的 NEW 徽标)。 */
  trailing?: ReactNode;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      role={checked === undefined ? 'menuitem' : 'menuitemradio'}
      aria-checked={checked}
      aria-disabled={disabled || undefined}
      aria-label={ariaLabel}
      aria-describedby={describedBy}
      title={title}
      data-testid={testId}
      onClick={disabled ? undefined : onClick}
      /*
       * 胶囊本身标识,菜单里五行长得一样(只有 aria-checked 留给读屏)。
       */
      className={`flex h-9 w-full items-center gap-2 rounded-[8px] px-3 py-2 text-left text-[13px] leading-5 font-medium transition-colors ${
        disabled
          ? 'cursor-not-allowed text-[#5c6166]'
          : 'cursor-pointer text-[#b0b4ba] hover:bg-white/[0.06] hover:text-[#edeef0]'
      }`}
    >
      <span aria-hidden="true" className="flex shrink-0 items-center">
        {icon}
      </span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {trailing}
    </button>
  );
}
