/**
 * GET /api/assets/facets —— Filters 里 Tool / Model 两个下拉的**真实**档位。
 *
 * ## 这个端点存在的唯一理由(api-B1)
 *
 * 结果」的假档位:库里真实出现的 tool_slug(`text-to-image` /
 * `create-character` / `create-pano` / `image-variants` …)与前端 `data.ts`
 * 那套工具 slug 的交集只有 `edit-image` 一个;model 侧库里只有 `nano-banana`
 * 与 `lyria-3-clip-preview`。所以档位必须取 DISTINCT 现算,不能写死。
 *
 * 反过来也成立:**这里返回什么,下拉里就必须出现什么**。模型层已经把 DISTINCT
 * 与 `visibleAssetWhere` 求过交(隐藏掉的资产不贡献计数,也就不会留下一个
 * 选了就 0 结果的档位),本 handler 只负责补显示名 —— `toFacetOptions` 保序
 * 等长,未登记的 slug 原样显示,一条都不许在这里被过滤掉。
 *
 * 无入参、无限流:它是纯读面,且每用户至多两条 GROUP BY(走
 * idx_media_asset_meta_tool / _model 前缀)。
 * 缓存:itemJson 恒发 no-store —— 新出的产物必须当场进下拉。
 */
import { toFacetOptions } from '@/shared/blocks/image-suite/asset-facet-labels';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { listAssetFacets } from '@/shared/models/media-asset';
import { getActiveOwner, getSignUser } from '@/shared/models/user';

export async function GET() {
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

    const { tools, models } = await listAssetFacets(user.id, {
      ownerId: owner.ownerId,
    });

    return itemJson({
      tools: toFacetOptions(tools),
      models: toFacetOptions(models),
    });
  } catch (err) {
    /*
     * 刻意不退化成 `{tools: [], models: []}`:空下拉与「这个库里没有任何工具
     * 归属」长得一模一样,故障会被伪装成一个合理的空态,而前端连报错的机会
     * 都没有(它拿到的是一个成功信封)。
     */
    console.error('[api/assets/facets] read failed', err);
    return errorJson('internal', 'asset facets failed');
  }
}
