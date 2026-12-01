/**
 * 钉选工具的前端目录:tool key ↔ 展示信息(label / href / 缩略图)。
 *
 * ## key 的取法:href 尾段(slug),不是完整 href、更不是 label
 *
 * - label 会改文案,不能当 key(#104 在 asset-detail 上的同款裁决);
 * - 完整 href 会在路由收敛时变(先例:#95 把 /tools/edit-image 收敛到
 *   /suite/edit-image),用它当 key 那次迁移就会丢掉用户的钉选;
 * - **尾段在那次收敛里恰好没变**(edit-image 还是 edit-image)——它是三者里
 *   最稳的身份。34 项唯一性由 tests/blocks/pinned-tools-catalog.test.ts 断言,
 *   以后加工具撞了尾段会当场红。
 *
 * ## 缩略图
 *
 * (rr 组件的 else 分支)。这里从 SUITE_TOOLS(17 项带图)按 slug 借图,
 * 借不到的 34-17 项交给渲染层画占位 —— 不拼 URL 不猜文件名(#102 九张
 * 缩略图贴错四张的教训:映射必须显式,缺槽位退化成占位而不是坏图)。
 */
import { TOOL_CATALOG } from '@/config/tools/catalog';
import { toolCardMedia } from '@/shared/blocks/ai-tools/assets';

import { SUITE_TOOLS, TOOL_GROUPS } from './data';

export { DEFAULT_PINNED_TOOL_KEYS } from '@/shared/contracts/pinned-tools';

export type PinnedToolEntry = {
  key: string;
  label: string;
  href: string;
  thumb?: string;
};

/** href 尾段 → slug。'/suite/edit-image' → 'edit-image'。 */
export function toolKeyFromHref(href: string): string {
  return href.split('/').filter(Boolean).pop() ?? href;
}

function buildCatalog(): Map<string, PinnedToolEntry> {
  const thumbBySlug = new Map<string, string>();
  for (const tool of SUITE_TOOLS) {
    // 显式 toolSlug 优先:href 指向落地页而非工作台的卡靠它入表(见 SuiteTool
    // 的字段注释)。没写就退回 href 尾段 —— 17 条里 16 条走这条默认路。
    thumbBySlug.set(tool.toolSlug ?? toolKeyFromHref(tool.href), tool.image);
  }

  for (const section of TOOL_CATALOG) {
    for (const card of section.cards) {
      const key = toolKeyFromHref(card.href);
      const poster = toolCardMedia(card.mediaKey ?? card.key)?.poster;
      if (poster && !thumbBySlug.has(key)) thumbBySlug.set(key, poster);
    }
  }

  const catalog = new Map<string, PinnedToolEntry>();
  for (const group of TOOL_GROUPS) {
    for (const item of group.items) {
      const key = toolKeyFromHref(item.href);
      catalog.set(key, {
        key,
        label: item.label,
        href: item.href,
        thumb: thumbBySlug.get(key),
      });
    }
  }
  return catalog;
}

/** 全工具目录(module 级构建一次;34 项,slug 键)。 */
export const PINNED_TOOL_CATALOG: ReadonlyMap<string, PinnedToolEntry> =
  buildCatalog();

/**
 * key 序列 → 可渲染条目。未知 key(工具下架、历史残留)静默过滤 ——
 * 这是「库侧不设 CHECK」的读面另一半。
 */
export function resolvePinnedEntries(keys: string[]): PinnedToolEntry[] {
  return keys
    .map((key) => PINNED_TOOL_CATALOG.get(key))
    .filter((entry): entry is PinnedToolEntry => entry != null);
}
