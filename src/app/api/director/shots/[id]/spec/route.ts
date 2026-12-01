import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import {
  listDirectorShotSpecs,
  saveDirectorShotSpec,
  ShotSpecError,
} from '@/shared/models/director-shot-spec';
import { getSignUser } from '@/shared/models/user';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');
    return itemJson(await listDirectorShotSpecs(user.id, (await params).id));
  } catch (err) {
    if (err instanceof ShotSpecError) return errorJson(err.code, err.message);
    console.error('[shot/spec] read failed', err);
    return errorJson('internal', 'Could not load shot specifications');
  }
}
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');
    return itemJson(
      await saveDirectorShotSpec(
        user.id,
        (await params).id,
        await request.json()
      )
    );
  } catch (err) {
    if (err instanceof ShotSpecError) return errorJson(err.code, err.message);
    console.error('[shot/spec] save failed', err);
    return errorJson('internal', 'Could not save shot specification');
  }
}
