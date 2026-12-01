/**
 * PATCH/DELETE /api/director/clips/[id] —— 单 clip 编辑(P5a):
 * 移动/裁剪/变速/字幕文本样式/同轨重排(before/after 锚点)/软删。
 */
import { DirectorClipPatchInput } from '@/shared/contracts/director';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import {
  patchDirectorClip,
  softDeleteDirectorClip,
} from '@/shared/models/director-clip';
import { getSignUser } from '@/shared/models/user';

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');
    const parsed = DirectorClipPatchInput.safeParse(await request.json());
    if (!parsed.success) {
      return errorJson('validation', 'invalid clip patch');
    }
    const { id } = await params;
    const ok = await patchDirectorClip(user.id, id, parsed.data);
    if (!ok) return errorJson('validation', 'clip not found');
    return itemJson({ updated: true });
  } catch (err) {
    console.error('[api/director/clips/:id] patch failed', err);
    return errorJson('internal', 'clip patch failed');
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
    const ok = await softDeleteDirectorClip(user.id, id);
    if (!ok) return errorJson('validation', 'clip not found');
    return itemJson({ removed: true });
  } catch (err) {
    console.error('[api/director/clips/:id] delete failed', err);
    return errorJson('internal', 'clip delete failed');
  }
}
