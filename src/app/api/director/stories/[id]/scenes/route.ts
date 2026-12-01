/**
 * POST /api/director/stories/[id]/scenes —— 建场景(Add Blank Scene /
 * New Scene 灰卡)。afterSceneId 缺省追加末尾;withShot 默认 true,
 */
import { DirectorSceneCreateInput } from '@/shared/contracts/director';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { createDirectorScene } from '@/shared/models/director-board';
import { getSignUser } from '@/shared/models/user';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');

    const parsed = DirectorSceneCreateInput.safeParse(
      await request.json().catch(() => ({}))
    );
    if (!parsed.success) return errorJson('validation', 'invalid scene input');

    const { id } = await params;
    const created = await createDirectorScene(user.id, id, parsed.data);
    if (!created) return errorJson('validation', 'scene create failed');

    return itemJson(created);
  } catch (err) {
    console.error('[api/director/stories/:id/scenes] post failed', err);
    return errorJson('internal', 'scene create failed');
  }
}
