/**
 * POST /api/director/stories/[id]/reconcile —— 生成作业对账(P3)。
 *
 * 编辑器挂载时与每个追单 job 终态时各调一次:把本 story 打标的
 * SUCCEEDED-未落版本 job 落成 generated 版本,并返回仍在跑的清单
 * (断线补账 —— 提交后关标签页,回来时账在这里补平)。幂等,可重入。
 */
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { reconcileDirectorGenerations } from '@/shared/models/director-board';
import { getSignUser } from '@/shared/models/user';

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');

    const { id } = await params;
    const result = await reconcileDirectorGenerations(user.id, id);
    if (!result) return errorJson('validation', 'story not found');

    return itemJson(result);
  } catch (err) {
    console.error('[api/director/stories/:id/reconcile] failed', err);
    return errorJson('internal', 'reconcile failed');
  }
}
