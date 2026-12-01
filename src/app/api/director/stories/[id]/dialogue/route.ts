import { ProductionError } from '@/platform/production/runtime';

import { DialogueSave } from '@/shared/contracts/director-dialogue';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import {
  getDirectorDialogue,
  saveDirectorDialogue,
} from '@/shared/models/director-dialogue';
import { ShotSpecError } from '@/shared/models/director-shot-spec';
import { getSignUser } from '@/shared/models/user';

type Context = { params: Promise<{ id: string }> };
export async function GET(_request: Request, { params }: Context) {
  const user = await getSignUser();
  if (!user) return errorJson('unauthenticated', 'Sign in required.');
  try {
    return itemJson(await getDirectorDialogue(user.id, (await params).id));
  } catch (error) {
    if (error instanceof ProductionError)
      return errorJson('validation', error.message);
    throw error;
  }
}
export async function PATCH(request: Request, { params }: Context) {
  const user = await getSignUser();
  if (!user) return errorJson('unauthenticated', 'Sign in required.');
  const parsed = DialogueSave.safeParse(await request.json().catch(() => null));
  if (!parsed.success)
    return errorJson(
      'validation',
      'Provide a revision and valid dialogue lines.'
    );
  try {
    return itemJson(
      await saveDirectorDialogue(user.id, (await params).id, parsed.data)
    );
  } catch (error) {
    if (error instanceof ProductionError || error instanceof ShotSpecError)
      return errorJson('conflict', error.message);
    throw error;
  }
}
