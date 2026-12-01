import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import {
  CanvasError,
  getDirectorCanvas,
  saveDirectorCanvas,
} from '@/shared/models/director-canvas';
import { getSignUser } from '@/shared/models/user';

type Context = { params: Promise<{ id: string }> };
export async function GET(_request: Request, { params }: Context) {
  const user = await getSignUser();
  if (!user) return errorJson('unauthenticated', 'Sign in required');
  try {
    return itemJson(await getDirectorCanvas(user.id, (await params).id));
  } catch (error) {
    if (error instanceof CanvasError)
      return errorJson(error.code, error.message);
    console.error('[director canvas] read failed', error);
    return errorJson('internal', 'Could not load the saved canvas');
  }
}
export async function PATCH(request: Request, { params }: Context) {
  const user = await getSignUser();
  if (!user) return errorJson('unauthenticated', 'Sign in required');
  try {
    return itemJson(
      await saveDirectorCanvas(user.id, (await params).id, await request.json())
    );
  } catch (error) {
    if (error instanceof CanvasError)
      return errorJson(error.code, error.message);
    console.error('[director canvas] save failed', error);
    return errorJson(
      'internal',
      'Could not save the canvas. Keep your local draft and retry.'
    );
  }
}
