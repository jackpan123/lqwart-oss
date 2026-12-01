import { DirectorSceneReviewInput } from '@/shared/contracts/director-scene-review';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import {
  getDirectorSceneReview,
  saveDirectorSceneReview,
} from '@/shared/models/director-scene-review';
import { getSignUser } from '@/shared/models/user';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');
    const { id } = await params;
    const state = await getDirectorSceneReview(user.id, id);
    return state ? itemJson(state) : errorJson('not_found', 'scene not found');
  } catch (error) {
    console.error('[api/director/scenes/:id/review] read failed', error);
    return errorJson('internal', 'scene review read failed');
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');
    const input = DirectorSceneReviewInput.safeParse(await request.json());
    if (!input.success)
      return errorJson(
        'validation',
        'actual playback confirmation and all four observations are required'
      );
    const { id } = await params;
    const result = await saveDirectorSceneReview(user.id, id, input.data);
    return result.ok
      ? itemJson(result.state)
      : errorJson(result.code, result.message);
  } catch (error) {
    console.error('[api/director/scenes/:id/review] save failed', error);
    return errorJson('internal', 'scene review save failed');
  }
}
