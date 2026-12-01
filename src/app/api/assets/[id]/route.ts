/**
 * GET /api/assets/[id] —— 详情弹层的增量补齐(端点 3)。
 * DELETE /api/assets/[id] —— 单卡软隐藏(UI 上的 `Delete`)。
 *
 * ## 一、GET 只补 REFERENCES,不是弹层的开屏依赖
 *
 * 弹层打开与 `‹ ›` 翻页都用手上的 `AssetLibraryItem` 整屏渲染(媒体区永不出现
 * spinner),这一跳回来之后只补参考图。端点仍必须存在:深链/刷新进来时列表项
 * `detail.item` 可以直接覆盖本地那一条,不需要两套字段映射。
 *
 * ## 二、DELETE 为什么还是「软隐藏」,以及为什么它不算第二个授权点
 *
 * wire 名 `hide`、HTTP 动词 `DELETE`,两者指的是同一件事:往
 * 用户共享的同一份行,「删除」对它们物理上也只能是按用户软隐藏 —— 于是
 * 「镜像资产能不能删」这个问题在这里结构性不存在(方案 §2.8)。
 *
 * 方案 §2.5 把「一条 batch 端点」立为纪律,理由是**每多一个 handler 就多一处
 * 能忘写属主校验的地方**。这个 DELETE 不违反它:它一行 SQL 都不自己写,整个
 * 动作转交 `setAssetsHidden()` —— 授权仍然只发生在 `resolveVisibleAssetIds()`
 * 那一个点上。它存在只是为了让「删一张卡」在 wire 上是一次 RESTful 的
 * `DELETE /api/assets/<id>`,而不是一条 body 里塞着单元素数组的 POST。
 *
 * 前端的对账逻辑(applied → 提交乐观补丁、skipped → 回滚)一份就够。
 *
 * ## 三、幂等与 404 的同形
 *
 * 重复 DELETE 同一条资产照样 200 且 id 在 `applied` 里 —— `setAssetsHidden`
 * 两个方向都带 `includeHidden`,理由见 models/asset-user-state.ts。而
 * 「不是你的」与「压根不存在」在模型层就已经不可区分,这里对两者回同一个
 */
import type { AssetBatchResult } from '@/shared/contracts/asset-mutations';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { getAssetDetail } from '@/shared/models/asset-detail';
import { setAssetsHidden } from '@/shared/models/asset-user-state';
import { getActiveOwner, getSignUser } from '@/shared/models/user';

/** 越权与不存在共用这一条,任何分支都不许改写它。 */
const NOT_FOUND_MESSAGE = 'asset not found';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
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

    const { id } = await params;
    const detail = await getAssetDetail(user.id, id, {
      ownerId: owner.ownerId,
    });
    if (!detail) {
      return errorJson('not_found', NOT_FOUND_MESSAGE);
    }

    return itemJson(detail);
  } catch (err) {
    console.error('[api/assets/:id] detail failed', err);
    return errorJson('internal', 'asset detail failed');
  }
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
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

    const { id } = await params;
    const outcome = await setAssetsHidden(user.id, [id], true, {
      ownerId: owner.ownerId,
    });

    /*
     * 单元素批量的零命中就是这一条资产不可见。这里判的是 `applied` 而不是
     * 写入影响行数:后者在幂等重放时天然为 0(dm-M1),照它判会让「再删一次
     * 已删掉的卡」回 404,前端把乐观补丁一回滚,卡片当着用户的面冒回来。
     */
    if (outcome.applied.length === 0) {
      return errorJson('not_found', NOT_FOUND_MESSAGE);
    }

    // satisfies 而不是裸对象:契约改了形状这里当场 tsc 红,而不是等前端读到
    // 一个缺字段的响应。
    return itemJson({
      action: 'hide',
      ...outcome,
    } satisfies AssetBatchResult);
  } catch (err) {
    console.error('[api/assets/:id] hide failed', err);
    return errorJson('internal', 'asset hide failed');
  }
}
