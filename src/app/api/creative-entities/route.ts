/**
 * GET / POST /api/creative-entities —— 角色 / 世界 / 物件 / 背景 / 风格。
 *
 * create-image 参考图区第二个来源(`Characters & Worlds`)的数据源,以及
 * `/suite/characters-and-worlds` 页的读写面。
 *
 * GET  ?kind=character  过滤单类;不带 kind = 全部(面板的 `All` 档)。
 * POST { kind, name, refs[], description?, thumbUrl? } 新建。
 *
 * refs 收的是**已经落在我们桶里**的 URL(资产库选图 / 先走 upload-image
 * 端点上传),schema 只校验是合法 URL —— 它们最终会作为 `visualReferences`
 * 提交给生图端点,而那条链上供应商本来就要能公网取到这些图。
 */
import { z } from 'zod';

import {
  CreativeEntity,
  CreativeEntityInput,
  CreativeEntityKind,
} from '@/shared/contracts/creative-entities';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import {
  createCreativeEntity,
  listCreativeEntities,
} from '@/shared/models/creative-entity';
import { getSignUser } from '@/shared/models/user';
import { UserVoiceAssetError } from '@/shared/models/user-voices';

const ListEnvelope = z.object({ entities: z.array(CreativeEntity) });

export async function GET(request: Request) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');

    const raw = new URL(request.url).searchParams.get('kind');
    const kind = CreativeEntityKind.safeParse(raw);
    // 未知 kind 当作「不过滤」而不是 400:面板的 tab 是我们自己给的,
    // 一个陈旧的书签不该让整个列表打不开。
    const entities = await listCreativeEntities(
      user.id,
      kind.success ? kind.data : undefined
    );

    return itemJson(ListEnvelope.parse({ entities }));
  } catch (err) {
    console.error('[api/creative-entities] read failed', err);
    return errorJson('internal', 'entity lookup failed');
  }
}

export async function POST(request: Request) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');

    const parsed = CreativeEntityInput.safeParse(await request.json());
    if (!parsed.success) {
      return errorJson(
        'validation',
        'name and at least one reference image are required'
      );
    }

    const entity = await createCreativeEntity(user.id, parsed.data);
    if (!entity) {
      return errorJson('conflict', 'you have reached the entity limit');
    }

    return itemJson(CreativeEntity.parse(entity));
  } catch (err) {
    if (err instanceof UserVoiceAssetError)
      return errorJson('validation', err.message);
    console.error('[api/creative-entities] create failed', err);
    return errorJson('internal', 'entity create failed');
  }
}
