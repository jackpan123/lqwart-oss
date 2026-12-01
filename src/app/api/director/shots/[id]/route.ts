/**
 * PATCH / DELETE /api/director/shots/[id] —— 移场景(Move to Scene)、
 * 场景内重排、切激活版本与软删。
 */
import { DirectorShotPatchInput } from '@/shared/contracts/director';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import {
  patchDirectorShot,
  softDeleteDirectorShot,
} from '@/shared/models/director-board';
import { getSignUser } from '@/shared/models/user';

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');

    const parsed = DirectorShotPatchInput.safeParse(await request.json());
    if (!parsed.success) return errorJson('validation', 'invalid shot patch');

    const { id } = await params;
    const ok = await patchDirectorShot(user.id, id, parsed.data);
    if (!ok) return errorJson('validation', 'shot not found');

    return itemJson({ updated: true });
  } catch (err) {
    console.error('[api/director/shots/:id] patch failed', err);
    return errorJson('internal', 'shot update failed');
  }
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');

    const { id } = await params;
    const ok = await softDeleteDirectorShot(user.id, id);
    if (!ok) return errorJson('validation', 'shot not found');

    return itemJson({ removed: true });
  } catch (err) {
    console.error('[api/director/shots/:id] delete failed', err);
    return errorJson('internal', 'shot delete failed');
  }
}
