/**
 * 侧栏钉选工具的读/写面(`user_ui_setting.pinned_tools`)。
 *
 * 三态语义(schema 表头注的唯一实现方):
 *   - 行不存在或列为 NULL → 从未定制,`customized:false`,前端显示默认集;
 *   - '[]' → 主动清空,`customized:true` + 空列表;
 *   - '["edit-image",…]' → 定制序列,数组序即显示序。
 *
 * 写面是读-改-写:单用户自己的 UI 偏好,并发冲突最坏丢一次点击且下次操作
 * 自愈(与 asset-user-state.ts 头注四「不开事务」同一论证)。首次写入时把
 * **默认集物化**成起点再应用本次修改 —— 这样「unpin 掉一个默认项」之后列是
 * 三项定制序列,而不是回落默认的幻觉。
 *
 * 列内容不可信按可信处理是错的:这一列历史上只由本文件写入,但防御性地把
 * 解析失败(手改库、旧版本残留)当作 NULL —— 宁可回落默认也不把 500 抛给
 * 侧栏渲染。
 */
import { eq, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import { userUiSetting } from '@/config/db/schema';
import {
  DEFAULT_PINNED_TOOL_KEYS,
  type PinnedToolsResult,
} from '@/shared/contracts/pinned-tools';

function parsePinnedColumn(raw: string | null): string[] | null {
  if (raw == null) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    return parsed.filter((key): key is string => typeof key === 'string');
  } catch {
    return null;
  }
}

async function readPinned(userId: string): Promise<string[] | null> {
  const rows = await db()
    .select({ pinnedTools: userUiSetting.pinnedTools })
    .from(userUiSetting)
    .where(eq(userUiSetting.userId, userId))
    .limit(1);
  if (rows.length === 0) return null;
  return parsePinnedColumn(rows[0].pinnedTools);
}

export async function getPinnedTools(
  userId: string
): Promise<PinnedToolsResult> {
  const pinned = await readPinned(userId);
  if (pinned == null) return { pinned: [], customized: false };
  return { pinned, customized: true };
}

/**
 * 应用一次「绝对目标态」修改并返回权威列表。
 *
 * 里再 pin 一次」有直观语义(提到最前)而非静默 no-op。
 */
export async function setPinnedTool(
  userId: string,
  toolKey: string,
  value: boolean
): Promise<PinnedToolsResult> {
  const current = (await readPinned(userId)) ?? [...DEFAULT_PINNED_TOOL_KEYS];

  const without = current.filter((key) => key !== toolKey);
  const next = value ? [toolKey, ...without] : without;
  const serialized = JSON.stringify(next);

  await db()
    .insert(userUiSetting)
    .values({ userId, pinnedTools: serialized })
    .onConflictDoUpdate({
      target: userUiSetting.userId,
      set: {
        pinnedTools: serialized,
        updatedAt: sql`now()`,
      },
    });

  return { pinned: next, customized: true };
}
