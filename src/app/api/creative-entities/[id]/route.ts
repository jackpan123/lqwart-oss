/**
 * PATCH / DELETE /api/creative-entities/[id] —— 单个实体的编辑与删除。
 *
 * PATCH 收 CreativeEntityPatch:出现的键才改,`null` 显式清空(voice 解绑),
 * `refs` 不收 null(实体至少一张参考图,清空等于删)。改不到(不存在 /
 * 不是自己的)回 404 —— 两种情况对外同形,不暴露「这个 id 存在但不属于你」。
 *
 * DELETE 幂等:删不存在的东西也回 ok,前端重试不需要区分。
 */
import {
  CreativeEntity,
  CreativeEntityPatch,
} from '@/shared/contracts/creative-entities';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import {
  deleteCreativeEntity,
  updateCreativeEntity,
} from '@/shared/models/creative-entity';
import { ShotSpecError } from '@/shared/models/creative-entity-versions';
import { getSignUser } from '@/shared/models/user';
import { UserVoiceAssetError } from '@/shared/models/user-voices';

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');

    const { id } = await params;
    const parsed = CreativeEntityPatch.safeParse(await request.json());
    if (!parsed.success) {
      return errorJson('validation', 'invalid entity patch');
    }

    const entity = await updateCreativeEntity(user.id, id, parsed.data);
    if (!entity) return errorJson('not_found', 'entity not found');

    return itemJson(CreativeEntity.parse(entity));
  } catch (err) {
    if (err instanceof UserVoiceAssetError)
      return errorJson('validation', err.message);
    console.error('[api/creative-entities/:id] patch failed', err);
    return errorJson('internal', 'entity update failed');
  }
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');

    const { id } = await params;
    await deleteCreativeEntity(user.id, id);
    return itemJson({ deleted: true });
  } catch (err) {
    if (err instanceof ShotSpecError) return errorJson(err.code, err.message);
    console.error('[api/creative-entities/:id] delete failed', err);
    return errorJson('internal', 'entity delete failed');
  }
}
