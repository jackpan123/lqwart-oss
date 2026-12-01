import { z } from 'zod';

import { publicActorSelection } from '@/shared/contracts/director-public-actors';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { md5 } from '@/shared/lib/hash';
import {
  createCreativeEntity,
  getCreativeEntity,
} from '@/shared/models/creative-entity';
import { getSignUser } from '@/shared/models/user';

const Input = z.object({
  actorId: z.string().uuid(),
  outfitId: z.string().min(1).max(40),
});
/** Copy a catalog outfit once per owner. Never calls an inference provider. */
export async function POST(request: Request) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');
    const input = Input.safeParse(await request.json());
    if (!input.success)
      return errorJson('validation', 'invalid actor selection');
    const selected = publicActorSelection(
      input.data.actorId,
      input.data.outfitId
    );
    if (!selected) return errorJson('not_found', 'actor outfit not found');
    const id = `ent_${md5(`${user.id}:director-public-actor:${selected.actor.id}:${selected.outfit.id}`)}`;
    // Return the user's current copy; repeated use must not overwrite their edits.
    const existing = await getCreativeEntity(user.id, id);
    if (existing) return itemJson(existing);
    const entity = await createCreativeEntity(
      user.id,
      {
        kind: 'character',
        name: selected.actor.name,
        refs: selected.refs,
        thumbUrl: selected.outfit.images.portrait,
        viewRefs: {
          multi_view: selected.outfit.images.threeView,
          face_id: selected.outfit.images.headshot,
        },
        characterSource: { flowType: 'image' },
      },
      id
    );
    return entity
      ? itemJson(entity)
      : errorJson('conflict', 'you have reached the entity limit');
  } catch (error) {
    console.error('[director/public-actors/import]', error);
    return errorJson('internal', 'actor import failed');
  }
}
