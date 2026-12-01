/**
 * POST /api/director/shots/[id]/versions —— 上传媒体作镜头新版本
 * (Current Shot 面板上传钮 / Recreate▾ Upload Media)。新版本即激活。
 * P2 只收 uploaded;生成版本 P3 走 job 管道落。
 */
import { DirectorVersionCreateInput } from '@/shared/contracts/director';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { createDirectorShotVersion } from '@/shared/models/director-board';
import { getSignUser } from '@/shared/models/user';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');

    const parsed = DirectorVersionCreateInput.safeParse(await request.json());
    if (!parsed.success) {
      return errorJson('validation', 'invalid version input');
    }

    const { id } = await params;
    const versionId = await createDirectorShotVersion(
      user.id,
      id,
      parsed.data
    );
    if (!versionId) return errorJson('validation', 'shot not found');

    return itemJson({ versionId });
  } catch (err) {
    console.error('[api/director/shots/:id/versions] post failed', err);
    return errorJson('internal', 'version create failed');
  }
}
