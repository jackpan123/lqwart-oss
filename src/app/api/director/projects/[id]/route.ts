/**
 * PATCH / DELETE /api/director/projects/[id] —— 项目卡的重命名与删除。
 * DELETE 是软删(deleted_at 置时),其下 story 同步软删。
 *
 * PATCH 两键都可选、至少给一个(与 stories/[id] 的 PatchBody 同口径):
 * - `name`:剧名。只写 project.name —— 剧集场景绝不能动各集 story.title
 *   (那是集标题;stories 路由的改名对剧集同样 skipProjectRename)。
 * - `seriesBible`:整部剧的设定圣经(0107,ADR 0008);null / 空白串 = 清掉。
 *   models 层尚无对应写函数,这一列的 UPDATE 直落本路由(与
 *   clips/[id]/split 直查库同口径),写完经 getDirectorProject 重读回契约。
 */
import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';

import { directorProject } from '@/config/db/schema';
import { db } from '@/core/db';
import {
  DIRECTOR_BRIEF_MAX,
  DirectorProject,
} from '@/shared/contracts/director';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import {
  getDirectorProject,
  renameDirectorProject,
  softDeleteDirectorProject,
} from '@/shared/models/director';
import { getSignUser } from '@/shared/models/user';

const PatchBody = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  /* 设定圣经与 brief 同上限;null / 空白串 = 清掉(与连载两本同语义)。 */
  seriesBible: z.string().max(DIRECTOR_BRIEF_MAX).nullable().optional(),
});

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');

    const parsed = PatchBody.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) {
      return errorJson('validation', 'invalid project patch');
    }

    const { name, seriesBible } = parsed.data;
    if (name === undefined && seriesBible === undefined) {
      return errorJson('validation', 'empty patch');
    }

    const { id } = await params;
    if (name !== undefined) {
      const renamed = await renameDirectorProject(user.id, id, name);
      if (!renamed) return errorJson('validation', 'project not found');
    }
    if (seriesBible !== undefined) {
      const rows = await db()
        .update(directorProject)
        .set({ seriesBible: seriesBible?.trim() || null })
        .where(
          and(
            eq(directorProject.userId, user.id),
            eq(directorProject.id, id),
            isNull(directorProject.deletedAt)
          )
        )
        .returning({ id: directorProject.id });
      if (!rows.length) return errorJson('validation', 'project not found');
    }

    const project = await getDirectorProject(user.id, id);
    if (!project) return errorJson('validation', 'project not found');

    return itemJson(DirectorProject.parse(project));
  } catch (err) {
    console.error('[api/director/projects/:id] patch failed', err);
    return errorJson('internal', 'project update failed');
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
    const removed = await softDeleteDirectorProject(user.id, id);
    if (!removed) return errorJson('validation', 'project not found');

    return itemJson({ removed: true });
  } catch (err) {
    console.error('[api/director/projects/:id] delete failed', err);
    return errorJson('internal', 'project delete failed');
  }
}
