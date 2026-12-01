/**
 * GET /api/assets —— 资产库读面(轨A BFF)。
 *
 * 工作台右面板的数据源。一张 media_asset 同时承载「本站生成产物」与
 * 这正是两类资产必须同表的原因:分表就要在应用层做跨表归并排序(见
 * models/credit.ts 的 getCreditLedger 被迫写的双源窗口注释)。
 *
 * 不走 platform-api:上游 /rpc/assets.signed 存在的唯一理由是 R2 签名,而这
 * 批对象经公开域直取(与 image-suite/asset-url.ts 同一条规则)。加那一跳会
 * 制造第二个授权点 —— 正是 platform-api app.ts 注释反对的事。
 *
 * ## 这个 handler 里**没有一行 per-field 代码**(fe-B8)
 *
 * 查询串的解析交给契约的 `parseAssetLibraryQuery`,解析结果整体透传给
 * `listLibraryAssets`。此前这里逐 key 写了两遍(safeParse 一遍、调模型再
 * 映射一遍),于是往契约里加一维筛选要同时改四处,漏了**不报错**,只是那一维
 * 静默失效 —— 前端筛了,后端当没看见,回一整页不相干的资产。改成透传之后,
 * 「契约加了参数但没人消费」落在 models 那张 `Record<筛选 key, 谓词>` 上,
 * 变成 tsc 编译错误。所以下面除 cursor 外**不许**再出现 `parsed.data.<字段>`。
 *
 * cursor 是唯一的例外,因为它必须先解码成 (createdAt, id):它是服务端出的
 * opaque token,不是筛选维度。
 *
 * 缓存:itemJson 恒发 no-store —— 收藏态与新出的产物必须即时可见。
 */
import { parseAssetLibraryQuery } from '@/shared/contracts/asset-library';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { decodeCursor, encodeCursor } from '@/shared/lib/cursor';
import { listLibraryAssets } from '@/shared/models/media-asset';
import { getActiveOwner, getSignUser } from '@/shared/models/user';

export async function GET(request: Request) {
  try {
    const user = await getSignUser();
    if (!user) {
      return errorJson('unauthenticated', 'sign in required');
    }
    // 当前归属主体(团队工作区第二期):Personal 时 ownerId === user.id,行为不变。
    const owner = (await getActiveOwner()) ?? {
      ownerType: 'user' as const,
      ownerId: user.id,
    };

    const parsed = parseAssetLibraryQuery(new URL(request.url).searchParams);
    if (!parsed.success) {
      return errorJson('validation', 'invalid asset library query');
    }

    const { cursor: cursorToken, ...filter } = parsed.data;

    // 坏 token 是客户端输入问题,回 validation 不是 500。
    const cursor = cursorToken ? decodeCursor(cursorToken) : undefined;
    if (cursorToken && !cursor) {
      return errorJson('validation', 'invalid cursor token');
    }

    const { items, hasMore } = await listLibraryAssets({
      userId: user.id,
      ownerId: owner.ownerId,
      cursor: cursor ?? undefined,
      ...filter,
    });

    // 游标由服务端出:客户端只原样回传,换编码方式不会破坏已发出去的前端。
    const last = items.at(-1);
    const nextCursor =
      hasMore && last
        ? encodeCursor({ createdAt: last.createdAt, id: last.id })
        : null;

    return itemJson({ items, nextCursor });
  } catch (err) {
    // 刻意不退化成空数组:那会把配置故障伪装成「你还没有任何资产」。
    console.error('[api/assets] list failed', err);
    return errorJson('internal', 'asset list failed');
  }
}
