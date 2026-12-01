'use client';

import type { ReactNode } from 'react';

import { AssetGoGenerateCta } from '@/shared/blocks/image-suite/asset-empty-cta';
import {
  AssetLibrary,
  type AssetLibraryProps,
} from '@/shared/blocks/image-suite/asset-library';

/**
 * `/media`(侧边栏 ASSETS → Media)与 `/suite/chat` 右栏 = 资产库的**全宽版**。
 *
 * 胶囊、网格占满整个内容区。所以这里没有第二套实现 —— 此前那 158 行硬编码
 * 「Nothing here yet」+ 一排无行为图标的静态壳整体废弃了。**再往这个文件里加
 * 任何控件都是走回头路**:全宽页与右面板的差异只允许存在于 `asset-library.tsx`
 * 的 `VARIANT` 表里。
 *
 * 有界高度由页面(`media/page.tsx`)那层 `flex h-full min-h-0 flex-col` 提供,
 * 不是这里 —— 理由见 `asset-library.tsx` 头注的 fe-B1。
 *
 * 批⑥(2026-09-02)起收聊天页要的几个 prop 并**原样透传**:会话 id / 气泡
 * 用户 id / 刷新令牌 / 在途格 / 新会话回调。这里不做任何判断 —— 三态语义
 * (`string` / `null` / `undefined`)写在 `AssetLibraryProps.chatSessionId` 上,
 * 在这一层再判一次就是把同一个判断写两遍。`/media` 什么都不传,行为一字不变。
 */
export function MediaLibrary({
  chatSessionId,
  coachmarkUserId,
  refreshToken,
  leadingCells,
  onStartNewChat,
  requestedScope,
}: {
  /** 见 `AssetLibraryProps.chatSessionId`。 */
  chatSessionId?: string | null;
  /** 见 `AssetLibraryProps.coachmarkUserId`。 */
  coachmarkUserId?: string;
  /** 见 `AssetLibraryProps.refreshToken`。 */
  refreshToken?: number;
  /** 在途生成格。单个节点或数组都收,进资产库前归一成数组。 */
  leadingCells?: ReactNode;
  /** 见 `AssetLibraryProps.onStartNewChat`。 */
  onStartNewChat?: () => void;
  /** 见 `AssetLibraryProps.requestedScope`(批⑦:确认卡 `View` → Current chat)。 */
  requestedScope?: AssetLibraryProps['requestedScope'];
} = {}) {
  return (
    <AssetLibrary
      variant="page"
      emptyState={<AssetGoGenerateCta />}
      chatSessionId={chatSessionId}
      coachmarkUserId={coachmarkUserId}
      refreshToken={refreshToken}
      leadingCells={toCellArray(leadingCells)}
      onStartNewChat={onStartNewChat}
      requestedScope={requestedScope}
    />
  );
}

/**
 * `AssetLibrary` 只吃数组形态的 `leadingCells`(它按**长度增长**判断「有新单
 * 受理 → 跳回网格」);宿主可能只给一个节点,这里归一。`null`/`undefined`
 * 归成 `undefined` 而不是 `[]`:长度 0 与「没传」在那边语义相同,但保持
 * `undefined` 让 `/media` 这条路径与改动前逐位一致。
 */
function toCellArray(cells: ReactNode): ReactNode[] | undefined {
  if (cells === null || cells === undefined) return undefined;
  return Array.isArray(cells) ? cells : [cells];
}
