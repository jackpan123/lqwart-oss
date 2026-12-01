/**
 * PATCH / DELETE /api/director/scenes/[id] —— 场景描述行内编辑、拖拽
 * 重排(锚点语义:beforeSceneId=落点在其前 / afterSceneId=落点在其后)
 * 与软删(其下镜头一并软删)。
 *
 * (`removeScene` 里 `selectOrderedScenes(...).length<=1` 直接 return;
 * `A story must have at least one scene`)。前端已经把钮禁掉了,这里是
 * 服务端那一半 —— 只挡界面等于没挡(直接打接口照样能把故事删空,
 * 而空故事在编辑器里是没有任何入口再建镜头的死局)。
 */
import { and, eq, isNull, sql } from 'drizzle-orm';

import { directorScene } from '@/config/db/schema';
import { db } from '@/core/db';
import { DirectorScenePatchInput } from '@/shared/contracts/director';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import {
  patchDirectorScene,
  softDeleteDirectorScene,
} from '@/shared/models/director-board';
import { getSignUser } from '@/shared/models/user';

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');

    const parsed = DirectorScenePatchInput.safeParse(await request.json());
    if (!parsed.success) return errorJson('validation', 'invalid scene patch');

    const { id } = await params;
    const ok = await patchDirectorScene(user.id, id, parsed.data);
    if (!ok) return errorJson('validation', 'scene not found');

    return itemJson({ updated: true });
  } catch (err) {
    console.error('[api/director/scenes/:id] patch failed', err);
    return errorJson('internal', 'scene update failed');
  }
}

/** 该场景所属故事里还剩几场(含它自己;属主校验一并落在 where 里)。 */
async function siblingSceneCount(
  userId: string,
  sceneId: string
): Promise<number | null> {
  const rows = await db()
    .select({ storyId: directorScene.storyId })
    .from(directorScene)
    .where(
      and(
        eq(directorScene.id, sceneId),
        eq(directorScene.userId, userId),
        isNull(directorScene.deletedAt)
      )
    )
    .limit(1);
  const storyId = rows[0]?.storyId;
  if (!storyId) return null;

  const counted = await db()
    .select({ total: sql<number>`count(*)::int` })
    .from(directorScene)
    .where(
      and(
        eq(directorScene.storyId, storyId),
        eq(directorScene.userId, userId),
        isNull(directorScene.deletedAt)
      )
    );
  return Number(counted[0]?.total ?? 0);
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');

    const { id } = await params;

    const remaining = await siblingSceneCount(user.id, id);
    if (remaining === null) return errorJson('validation', 'scene not found');
    if (remaining <= 1) {
      return errorJson('validation', 'a story must have at least one scene');
    }

    const ok = await softDeleteDirectorScene(user.id, id);
    if (!ok) return errorJson('validation', 'scene not found');

    return itemJson({ removed: true });
  } catch (err) {
    console.error('[api/director/scenes/:id] delete failed', err);
    return errorJson('internal', 'scene delete failed');
  }
}
