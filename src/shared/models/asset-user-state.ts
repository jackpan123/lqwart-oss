/**
 * 资产的**每用户状态**写面:收藏(`media_asset_favorite`)与软隐藏
 * (`media_asset_hidden`)。标签/文件夹的写面在 models/asset-taxonomy.ts,
 * 两边共用本文件导出的 `applyAssetBatch()`。
 *
 * ## 一、鉴权与写入物理分离(dm-M1,本文件存在的主要理由)
 *
 * 写入语句一律 `ON CONFLICT DO NOTHING` / `DELETE … WHERE`,它们的 rowCount
 * 在**幂等重放**时天然是 0 —— 与「这个 id 不是你的」在 rowCount 上无法区分。
 * 于是「影响行数为 0 ⇒ 404」这条经典写法在这里是错的:第二次收藏同一条
 * 资产会回 404,前端把乐观补丁一弹,星星就当着用户的面跳回去。
 *
 * 正确的形状是把两件事拆开:
 *
 * ```
 * ① resolveVisibleAssetIds(uid, ids)   ← 唯一授权判定点(models/media-asset.ts)
 * ② 一条 INSERT/DELETE 覆盖 visible    ← rowCount 从此不承担任何语义
 * ③ applied = visible;skipped = 差集   ← 全空由路由翻成 404
 * ```
 *
 * `applyAssetBatch()` 就是这个形状的唯一实现:写回调只可能收到**已鉴权、
 * 已去重、非空**的 id 数组。想绕开鉴权就得绕开这个函数,而那在 review 里是
 * 一眼可见的 —— 这比在每个动作里各写一遍 WHERE 结实得多。
 *
 * ## 二、越权与不存在,在这一层就已经不可区分
 *
 * `resolveVisibleAssetIds` 对「查无此行」和「行在但不是你的」返回同样的东西
 * (都不出现在结果里),两者一起变成 `{ id, reason: 'not_found' }`。路由据此
 * 的报错」把这两类分开。
 *
 * 这里写的每一行都是 `(user_id, asset_id)` 侧表,`media_asset` /
 * 行**,所以「删除」对它们物理上只能是按用户软隐藏:A 隐藏之后 B 照样看得
 * 见,而 A 的库里它消失了。收藏/打标/归档同理,各写各的私有行。于是「镜像
 * 资产能不能被删/打标/移动」这个问题结构性不存在(方案 §2.8),代码里一个
 * `if (ownerId === LIBRARY_OWNER_ID)` 都不该出现。
 *
 * ## 四、不开事务
 *
 * ② 是单条语句,本身原子。①②之间的 TOCTOU 窗口最坏是「给一条刚被用户自己
 * 隐藏的资产加了个收藏」——可见集合只会因该用户自己的动作缩小,无跨用户
 * 影响,也没有资金/内核不变量参与。为它开一个事务只是徒增一次往返。
 *
 * ## 五、方言
 *
 * e2e 另有一条 sqlite 车道)。MySQL 不在射程内:`schema.mysql.ts` 压根没有
 * 这几张侧表(方案 §1.7「schema.mysql.ts 不动」)。
 */
import { and, eq, inArray } from 'drizzle-orm';

import { db } from '@/core/db';
import { mediaAssetFavorite, mediaAssetHidden } from '@/config/db/schema';
import type { AssetBatchResult } from '@/shared/contracts/asset-mutations';
import { resolveVisibleAssetIds } from '@/shared/models/media-asset';

/**
 * 批量写的结果 = 响应体减去 `action`(那个由路由从请求里原样带回)。
 *
 * 从契约类型派生而不是另写一份 interface:契约改了形状(比如 skipped 多一个
 * 字段),这里会当场 tsc 报错,而不是等到运行时前端读到一个缺字段的对象。
 */
export type AssetBatchOutcome = Omit<AssetBatchResult, 'action'>;

/**
 * 两边不一致的后果很隐蔽:归一化更松的一侧会把一个永远不可能进 `applied`
 * 的 id 留在 `skipped` 里,用户看到「18 项里有 1 项失败」却怎么也查不出是哪
 * 一项。契约层的 `z.string().min(1)` 已经挡掉空串,这里的 filter 是给非 HTTP
 * 调用方(脚本、测试)兜底。
 */
function dedupeAssetIds(assetIds: string[]): string[] {
  return [...new Set(assetIds)].filter((id) => id.length > 0);
}

export interface ApplyAssetBatchParams {
  userId: string;
  /** 客户端给的原始 id 数组;去重与保序在这里做。 */
  assetIds: string[];
  /**
   * 是否把「该用户已软隐藏」的资产也算作可见。
   *
   * 唯一的正当用途是**撤销删除**类动作:已隐藏的行对该用户不可见,不放宽
   * 就永远撤销不了。放宽的只是这一条自己的状态,属主与 `state='STORED'`
   * 两道判定一个不少 —— 所以它不是权限口子。
   */
  includeHidden?: boolean;
  /**
   * 当前归属主体(团队工作区第二期):缺省 = userId;工作区时 organization.id。
   * 只换属主判据这一维;收藏 / 隐藏 / 标签 / 文件夹的侧表行仍按 userId 写。
   */
  ownerId?: string;
  /**
   * 真正的写入。**只可能收到已鉴权、已去重、非空的 id 数组**:
   * - 已鉴权:入参就是 `resolveVisibleAssetIds` 的输出;
   * - 非空:零命中时根本不调用它(drizzle 的 `.values([])` 会直接抛,
   *   而这本该是一条 404,不是 500)。
   */
  write: (visibleAssetIds: string[]) => Promise<void>;
}

/**
 * 「先鉴权、再写入、最后算差集」的唯一实现,四个批量动作共用。
 *
 * 返回的 `applied` 保持入参顺序(`resolveVisibleAssetIds` 的契约),
 * `applied ∪ skipped` 恰好覆盖去重后的全部入参 id。
 */
export async function applyAssetBatch({
  userId,
  assetIds,
  includeHidden,
  ownerId,
  write,
}: ApplyAssetBatchParams): Promise<AssetBatchOutcome> {
  const requested = dedupeAssetIds(assetIds);
  if (requested.length === 0) return { applied: [], skipped: [] };

  const visible = await resolveVisibleAssetIds(userId, requested, {
    includeHidden,
    ownerId,
  });

  // 零命中就别去打数据库了:这条请求的终点是 404,写一条空语句只是白跑一趟。
  if (visible.length > 0) await write(visible);

  const applied = new Set(visible);
  return {
    applied: visible,
    skipped: requested
      .filter((id) => !applied.has(id))
      // 越权与不存在共用这一个 reason,见文件头注二。
      .map((id) => ({ id, reason: 'not_found' as const })),
  };
}

/**
 * 收藏 / 取消收藏(☆)。
 *
 * `value:true` 走 `ON CONFLICT DO NOTHING`(而不是先查再插):并发双击时
 * 「查到没有 → 插入」会撞主键抛 500,而 DO NOTHING 天然是幂等的。
 * 同一条资产可能同时被十个用户收藏着。
 *
 * 已被自己软隐藏的资产在这里**不可见**(不放宽 includeHidden):它已经不在
 * 用户的任何一张列表里,给它加星是一次无处显示的写入。
 */
export function setAssetsFavorite(
  userId: string,
  assetIds: string[],
  value: boolean,
  opts?: { ownerId?: string }
): Promise<AssetBatchOutcome> {
  return applyAssetBatch({
    userId,
    assetIds,
    ownerId: opts?.ownerId,
    write: async (ids) => {
      if (value) {
        await db()
          .insert(mediaAssetFavorite)
          .values(ids.map((assetId) => ({ userId, assetId })))
          .onConflictDoNothing();
        return;
      }
      await db()
        .delete(mediaAssetFavorite)
        .where(
          and(
            eq(mediaAssetFavorite.userId, userId),
            inArray(mediaAssetFavorite.assetId, ids)
          )
        );
    },
  });
}

/**
 * 软隐藏 / 撤销(UI 上的 `Delete` / 撤销删除)。
 *
 * ## 为什么两个方向都带 `includeHidden: true`
 *
 * 方案 §2.7 写的是「includeHidden 的唯一消费者是 hide value:false」。这里
 * 有意放宽到整个 hide 动作,理由是**幂等**:`value:true` 若按默认可见性判定,
 * 第一次隐藏成功之后这条资产对该用户就不可见了,同一条请求重放(网络抖动
 * 后的自动重试是最常见的重放来源)会拿到 404 —— 前端把乐观补丁一回滚,
 * 明明已经删掉的卡片又冒回来,而它在库里其实是隐藏着的。方案 §2.5 自己也
 * 写着「四个动作收绝对目标态,重放 N 次 ≡ 1 次」,两句话里这一句更靠近意图。
 *
 * 放宽的代价为零:`visibleAssetWhere(uid, { includeHidden: true })` 只是不再
 * 排除**该用户自己**隐藏的行,属主(`owner_id ∈ {uid, 镜像}`)与
 * `state='STORED'` 两道判定原样保留,别人的资产照样是 404。
 *
 * 撤销走 DELETE 而不是给隐藏行加 `state` 列:「有没有这一行」本身就是全部
 * 语义,多一列状态就多一种「行在但无效」的中间态要处理。
 */
export function setAssetsHidden(
  userId: string,
  assetIds: string[],
  value: boolean,
  opts?: { ownerId?: string }
): Promise<AssetBatchOutcome> {
  return applyAssetBatch({
    userId,
    assetIds,
    includeHidden: true,
    ownerId: opts?.ownerId,
    write: async (ids) => {
      if (value) {
        await db()
          .insert(mediaAssetHidden)
          .values(ids.map((assetId) => ({ userId, assetId })))
          .onConflictDoNothing();
        return;
      }
      await db()
        .delete(mediaAssetHidden)
        .where(
          and(
            eq(mediaAssetHidden.userId, userId),
            inArray(mediaAssetHidden.assetId, ids)
          )
        );
    },
  });
}
