import { z } from 'zod';

import { DirectorPersonalPresetInput } from '@/shared/contracts/director-personal-presets';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import {
  deleteDirectorPersonalPreset,
  listDirectorPersonalPresets,
  saveDirectorPersonalPreset,
} from '@/shared/models/director-personal-presets';
import { getSignUser } from '@/shared/models/user';

export async function GET() {
  const user = await getSignUser();
  if (!user) return errorJson('unauthenticated', 'Sign in required.');
  return itemJson(await listDirectorPersonalPresets(user.id));
}
export async function POST(request: Request) {
  const user = await getSignUser();
  if (!user) return errorJson('unauthenticated', 'Sign in required.');
  const parsed = DirectorPersonalPresetInput.extend({
    id: z.string().max(64).optional(),
  }).safeParse(await request.json().catch(() => null));
  if (!parsed.success) return errorJson('validation', 'Invalid preset.');
  if (parsed.data.kind === 'template' && parsed.data.content.length > 4000)
    return errorJson('validation', 'Templates are limited to 4000 characters.');
  const result = await saveDirectorPersonalPreset(
    user.id,
    parsed.data,
    parsed.data.id
  );
  return result
    ? itemJson(result)
    : errorJson('not_found', 'Preset not found.');
}
export async function DELETE(request: Request) {
  const user = await getSignUser();
  if (!user) return errorJson('unauthenticated', 'Sign in required.');
  const parsed = z
    .object({ id: z.string().max(64) })
    .safeParse(await request.json().catch(() => null));
  if (!parsed.success) return errorJson('validation', 'Invalid preset.');
  return (await deleteDirectorPersonalPreset(user.id, parsed.data.id))
    ? itemJson({ deleted: true })
    : errorJson('not_found', 'Preset not found.');
}
