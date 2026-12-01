/**
 * GET /api/assets/[id]/generation-input —— Recreate(重建)回填包。
 *
 * 资产卡 `Use ⌄ → Recreate image` 与详情弹层同名动作的数据源:把该资产
 * 生成时的完整用户请求(job.input,受理时写死)投影成白名单字段,由前端
 * (prompt/model/参考图),一档都没有回 404 —— 前端把 Recreate 置灰。
 *
 * 越权与不存在同回 404 同 message(与 /api/assets/[id] 同纪律,不给存在性
 * 探针留缝);可见性判据在模型层 `visibleAssetWhere`,本文件零 SQL。
 */
import { AssetGenerationInput } from '@/shared/contracts/asset-library';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { getAssetGenerationInput } from '@/shared/models/asset-detail';
import { getActiveOwner, getSignUser } from '@/shared/models/user';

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
    const input = await getAssetGenerationInput(user.id, id, {
      ownerId: owner.ownerId,
    });
    if (!input) {
      return errorJson('not_found', NOT_FOUND_MESSAGE);
    }

    return itemJson(AssetGenerationInput.parse(input));
  } catch (err) {
    console.error('[api/assets/:id/generation-input] failed', err);
    return errorJson('internal', 'generation input failed');
  }
}
