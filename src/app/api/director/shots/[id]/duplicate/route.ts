/**
 * POST /api/director/shots/[id]/duplicate —— ⋮ 菜单 Duplicate:新镜头插
 * 在源镜头之后,版本整套复制,活动指针换到新版本副本。
 */
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { duplicateDirectorShot } from '@/shared/models/director-board';
import { getSignUser } from '@/shared/models/user';

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');

    const { id } = await params;
    const shotId = await duplicateDirectorShot(user.id, id);
    if (!shotId) return errorJson('validation', 'shot not found');

    return itemJson({ shotId });
  } catch (err) {
    console.error('[api/director/shots/:id/duplicate] post failed', err);
    return errorJson('internal', 'shot duplicate failed');
  }
}
