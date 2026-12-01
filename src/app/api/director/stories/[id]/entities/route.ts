/**
 * story ↔ creative_entity 绑定(批④,0062):编辑器右栏 Characters & World。
 *
 * GET    列出这个故事绑定的实体(分组由 entity.kind 决定,读面不分组)
 * POST   绑定一个已有实体({ entityId })—— 幂等,重复绑不报错
 * DELETE 解绑(?entityId=)—— 幂等
 *
 * 属主校验全部在模型层的 where / 外键里(别人的 story 与不存在同为拒)。
 */
import { z } from 'zod';

import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import {
  attachDirectorSeriesCharacter,
  detachStoryEntity,
  listStoryEntities,
} from '@/shared/models/creative-entity';
import { getSignUser } from '@/shared/models/user';

const AttachInput = z.object({ entityId: z.string().min(1).max(64) });

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');
    const { id } = await params;
    const entities = await listStoryEntities(user.id, id);
    if (!entities) return errorJson('validation', 'story not found');
    return itemJson({ entities });
  } catch (err) {
    console.error('[api/director/stories/:id/entities] GET failed', err);
    return errorJson('internal', 'could not load story entities');
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');
    const parsed = AttachInput.safeParse(
      await request.json().catch(() => null)
    );
    if (!parsed.success) return errorJson('validation', 'entityId is required');

    const { id } = await params;
    const ok = await attachDirectorSeriesCharacter(
      user.id,
      id,
      parsed.data.entityId
    );
    if (!ok) return errorJson('validation', 'story or entity not found');

    const entities = await listStoryEntities(user.id, id);
    return itemJson({ entities: entities ?? [] });
  } catch (err) {
    console.error('[api/director/stories/:id/entities] POST failed', err);
    return errorJson('internal', 'could not attach entity');
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');
    const entityId = new URL(request.url).searchParams.get('entityId');
    if (!entityId) return errorJson('validation', 'entityId is required');

    const { id } = await params;
    await detachStoryEntity(user.id, id, entityId);
    const entities = await listStoryEntities(user.id, id);
    return itemJson({ entities: entities ?? [] });
  } catch (err) {
    console.error('[api/director/stories/:id/entities] DELETE failed', err);
    return errorJson('internal', 'could not detach entity');
  }
}
