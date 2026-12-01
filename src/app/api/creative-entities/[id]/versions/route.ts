import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import {
  listCreativeEntityVersions,
  saveCreativeEntityVersion,
  ShotSpecError,
} from '@/shared/models/creative-entity-versions';
import { getSignUser } from '@/shared/models/user';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');
    return itemJson(
      await listCreativeEntityVersions(user.id, (await params).id)
    );
  } catch (err) {
    if (err instanceof ShotSpecError) return errorJson(err.code, err.message);
    console.error('[entity/versions] read failed', err);
    return errorJson('internal', 'Could not load asset versions');
  }
}
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');
    return itemJson(
      await saveCreativeEntityVersion(
        user.id,
        (await params).id,
        await request.json()
      )
    );
  } catch (err) {
    if (err instanceof ShotSpecError) return errorJson(err.code, err.message);
    console.error('[entity/versions] save failed', err);
    return errorJson('internal', 'Could not save asset version');
  }
}
