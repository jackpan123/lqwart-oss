/**
 * GET/POST /api/pinned-tools —— 侧栏钉选工具的读与写。
 *
 * 形状与纪律照 /api/assets/batch:middleware 的 matcher 把整个 /api 排除在外,
 * handler 自己鉴权;写面收绝对目标态(重放 N 次 ≡ 1 次,见 contracts/
 * pinned-tools.ts);词表校验只做形状(slug 字符集),不查目录 —— 目录是前端
 * 数据,读面对未知 key 静默过滤,让「工具下架」不需要动后端。
 *
 * 这条端点没有资产 id,不存在越权面(每个用户只碰自己那一行),所以没有
 * asset-user-state 那套 resolveVisible 前置 —— userId 从会话取,WHERE 即鉴权。
 */
import { PinnedToolsMutation } from '@/shared/contracts/pinned-tools';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { getPinnedTools, setPinnedTool } from '@/shared/models/pinned-tools';
import { getSignUser } from '@/shared/models/user';

export async function GET() {
  try {
    const user = await getSignUser();
    if (!user) {
      return errorJson('unauthenticated', 'sign in required');
    }
    return itemJson(await getPinnedTools(user.id));
  } catch (err) {
    console.error('[api/pinned-tools] read failed', err);
    return errorJson('internal', 'pinned tools read failed');
  }
}

export async function POST(request: Request) {
  try {
    const user = await getSignUser();
    if (!user) {
      return errorJson('unauthenticated', 'sign in required');
    }

    const raw: unknown = await request.json().catch(() => undefined);
    const parsed = PinnedToolsMutation.safeParse(raw);
    if (!parsed.success) {
      return errorJson('validation', 'invalid pinned tools request');
    }

    return itemJson(
      await setPinnedTool(user.id, parsed.data.toolKey, parsed.data.value)
    );
  } catch (err) {
    console.error('[api/pinned-tools] write failed', err);
    return errorJson('internal', 'pinned tools write failed');
  }
}
