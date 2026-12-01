import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { CanvasError } from '@/shared/models/director-canvas';
import { commandDirectorCanvas } from '@/shared/models/director-canvas-commands';
import { ShotSpecError } from '@/shared/models/director-shot-spec';
import { getActiveOwner, getSignUser } from '@/shared/models/user';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await getSignUser();
  if (!user) return errorJson('unauthenticated', 'Sign in required');
  try {
    const owner = (await getActiveOwner()) ?? {
      ownerType: 'user' as const,
      ownerId: user.id,
    };
    return itemJson(
      await commandDirectorCanvas(
        user.id,
        (await params).id,
        await request.json(),
        owner
      )
    );
  } catch (error) {
    if (error instanceof CanvasError || error instanceof ShotSpecError)
      return errorJson(error.code, error.message);
    console.error('[director canvas] command failed', error);
    return errorJson('internal', 'Could not apply this canvas action');
  }
}
