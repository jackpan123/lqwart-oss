/**
 * POST /api/director/scenes/[id]/shots —— 建空镜头(+ Add Shot / 镜头条
 * [+] 插入 / ⋮ Insert shot before|after)。
 */
import { DirectorShotCreateInput } from '@/shared/contracts/director';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { createDirectorShot } from '@/shared/models/director-board';
import { getSignUser } from '@/shared/models/user';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');

    const parsed = DirectorShotCreateInput.safeParse(
      await request.json().catch(() => ({}))
    );
    if (!parsed.success) return errorJson('validation', 'invalid shot input');

    const { id } = await params;
    const shotId = await createDirectorShot(user.id, id, parsed.data);
    if (!shotId) return errorJson('validation', 'shot create failed');

    return itemJson({ shotId });
  } catch (err) {
    console.error('[api/director/scenes/:id/shots] post failed', err);
    return errorJson('internal', 'shot create failed');
  }
}
