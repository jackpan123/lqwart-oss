import { and, eq, isNull } from 'drizzle-orm';

import { db } from '@/core/db';
import { directorScene } from '@/config/db/schema';
import { DirectorScenePlanInput } from '@/shared/contracts/director-scene-plan';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import {
  getDirectorScenePlan,
  saveDirectorScenePlan,
} from '@/shared/models/director-scene-plan';
import { getSignUser } from '@/shared/models/user';

async function ownedScene(userId: string, id: string) {
  const [scene] = await db()
    .select({ storyId: directorScene.storyId })
    .from(directorScene)
    .where(
      and(
        eq(directorScene.id, id),
        eq(directorScene.userId, userId),
        isNull(directorScene.deletedAt)
      )
    )
    .limit(1);
  return scene;
}
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');
    const { id } = await params;
    const scene = await ownedScene(user.id, id);
    if (!scene) return errorJson('not_found', 'Scene not found');
    return itemJson(await getDirectorScenePlan(user.id, scene.storyId, id));
  } catch (error) {
    console.error('[scene/plan] read failed', error);
    return errorJson('internal', 'Could not load scene plan');
  }
}
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');
    const { id } = await params;
    const scene = await ownedScene(user.id, id);
    if (!scene) return errorJson('not_found', 'Scene not found');
    const parsed = DirectorScenePlanInput.safeParse(
      await request.json().catch(() => null)
    );
    if (!parsed.success)
      return errorJson('validation', 'Invalid scene plan', {
        details: parsed.error.issues,
      });
    const result = await saveDirectorScenePlan(
      user.id,
      scene.storyId,
      id,
      parsed.data
    );
    return result.ok
      ? itemJson(result)
      : errorJson('validation', result.message, { details: result.issues });
  } catch (error) {
    console.error('[scene/plan] save failed', error);
    return errorJson('internal', 'Could not save scene plan');
  }
}
