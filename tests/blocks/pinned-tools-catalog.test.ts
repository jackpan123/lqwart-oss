/**
 * 钉选工具目录的两条结构断言。
 *
 * tool_key 的取法是「href 尾段」—— 这条约定成立的前提是全目录尾段唯一。
 * 以后往 TOOL_GROUPS 加工具时如果撞了尾段(比如 /tools/upscale 与
 * /suite/upscale),这里当场红,而不是等到两个工具的钉选状态互相串。
 */
import { describe, expect, it } from 'vitest';

import { SUITE_TOOLS, TOOL_GROUPS } from '@/shared/blocks/home/data';
import {
  PINNED_TOOL_CATALOG,
  resolvePinnedEntries,
  toolKeyFromHref,
} from '@/shared/blocks/home/pinned-tools';
import { DEFAULT_PINNED_TOOL_KEYS } from '@/shared/contracts/pinned-tools';

describe('pinned tools catalog', () => {
  it('全目录 tool key(href 尾段)互不相同', () => {
    const keys = TOOL_GROUPS.flatMap((group) =>
      group.items.map((item) => toolKeyFromHref(item.href))
    );
    expect(new Set(keys).size).toBe(keys.length);
    expect(PINNED_TOOL_CATALOG.size).toBe(keys.length);
  });

  /**
   * 故意**不**对应任何钉选工具的卡,要显式登记并写明理由 —— 这条名单本身就是
   * 「例外必须声明」这条纪律。**href 指向落地页**不是列进这里的理由:那种情况
   * 写 `toolSlug` 就行(见 Text to Video),列进来等于放弃那张卡的缩略图。
   */
  const NOT_A_PINNABLE_TOOL = new Map([
    // 不在 34 项工具目录里,只在首页网格露出,压根不可钉选,自然也不需要缩略图。
    ['ad-remake', 'Ad Remake'],
  ]);

  /** 缩略图的入表键:显式 toolSlug 优先,否则 href 尾段(与 buildCatalog 同一条)。 */
  const thumbKeyOf = (tool: (typeof SUITE_TOOLS)[number]) =>
    tool.toolSlug ?? toolKeyFromHref(tool.href);

  it('SUITE_TOOLS 每张卡的缩略图键都落在钉选目录里', () => {
    // 对不上时后果是**静默**的:钉选行借不到图掉成灰占位块;若这个键还进了
    // DEFAULT_PINNED_TOOL_KEYS,那一行直接不出现(读面按约定过滤未知 key)。
    // 2026-08-23 连栽两次:Edit Video 收敛到 /suite/modify-video 后默认四件套与
    // 本表都还留着 /tools 时代的 'edit-video';Text to Video 的 href 是营销落地页,
    // 尾段 'ai-video-generator' 跟工具 slug 'create-video' 对不上。
    const offenders = SUITE_TOOLS.map((tool) => ({
      title: tool.title,
      key: thumbKeyOf(tool),
    })).filter(
      (entry) =>
        !PINNED_TOOL_CATALOG.has(entry.key) &&
        !NOT_A_PINNABLE_TOOL.has(entry.key)
    );
    expect(offenders).toEqual([]);
  });

  it('toolSlug 只在 href 尾段确实对不上时才写(免得成为一层可有可无的间接)', () => {
    const redundant = SUITE_TOOLS.filter(
      (tool) => tool.toolSlug && tool.toolSlug === toolKeyFromHref(tool.href)
    ).map((tool) => tool.title);
    expect(redundant).toEqual([]);
  });

  it('Text to Video 的缩略图挂在 create-video 上(href 停在落地页)', () => {
    const [entry] = resolvePinnedEntries(['create-video']);
    expect(entry?.href).toBe('/suite/create-video');
    expect(entry?.thumb).toBeTruthy();
  });

  it('默认四件套全部在目录里,且解析保序、未知 key 被静默过滤', () => {
    const entries = resolvePinnedEntries([
      ...DEFAULT_PINNED_TOOL_KEYS,
      'no-such-tool',
    ]);
    expect(entries.map((entry) => entry.key)).toEqual([
      ...DEFAULT_PINNED_TOOL_KEYS,
    ]);
    // 侧栏行要渲染缩略图 —— 默认四件套必须都有图,别让首屏出灰方块。
    for (const entry of entries) expect(entry.thumb).toBeTruthy();
  });
});
