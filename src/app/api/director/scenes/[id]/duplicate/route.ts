/**
 * POST /api/director/scenes/[id]/duplicate —— Scene 视图场景行的
 * Copy scene:新场景插在源场景之后,场内镜头连同版本行整套复制。
 */
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { duplicateDirectorScene } from '@/shared/models/director-board';
import { getSignUser } from '@/shared/models/user';

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');

    const { id } = await params;
    const sceneId = await duplicateDirectorScene(user.id, id);
    if (!sceneId) return errorJson('validation', 'scene not found');

    return itemJson({ sceneId });
  } catch (err) {
    console.error('[api/director/scenes/:id/duplicate] post failed', err);
    return errorJson('internal', 'scene duplicate failed');
  }
}
