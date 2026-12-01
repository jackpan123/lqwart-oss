/**
 * DELETE /api/director/versions/[id] —— 删镜头版本;删的是激活版本时
 * 指针回退到最新剩余版本(可为 null → 空镜头)。
 */
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { softDeleteDirectorShotVersion } from '@/shared/models/director-board';
import { getSignUser } from '@/shared/models/user';

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');

    const { id } = await params;
    const ok = await softDeleteDirectorShotVersion(user.id, id);
    if (!ok) return errorJson('validation', 'version not found');

    return itemJson({ removed: true });
  } catch (err) {
    console.error('[api/director/versions/:id] delete failed', err);
    return errorJson('internal', 'version delete failed');
  }
}
