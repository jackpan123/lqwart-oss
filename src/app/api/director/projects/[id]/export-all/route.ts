/**
 * POST /api/director/projects/[id]/export-all —— 整剧批量导出(S5,ADR 0008)。
 *
 * 遍历 project 下未删 story,逐个走单集同一条受理路径(createDirectorExport
 * + dispatchDirectorExport):受理即快照、单 story 单在途的唯一索引背书全部
 * 复用 —— 空时间线返 null、在途撞 busy,都自然落进 skipped,重复 POST 会跳过仍在途的集;已完成的集会创建新的导出快照。派发失败的单就地标 failed,
 * 不留永远 queued 的僵尸(单集路由同纪律)。
 **/
import { DirectorExportInput } from '@/shared/contracts/director';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { dispatchDirectorExport } from '@/shared/lib/platform-client';
import {
  getDirectorProject,
  listDirectorStories,
} from '@/shared/models/director';
import {
  createDirectorExport,
  DirectorExportIncompleteError,
} from '@/shared/models/director-export';
import { DirectorQualityRequiredError } from '@/shared/models/director-quality';
import { getSignUser } from '@/shared/models/user';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');

    const parsed = DirectorExportInput.safeParse(
      await request.json().catch(() => ({}))
    );
    if (!parsed.success) return errorJson('validation', 'invalid export input');

    const { id } = await params;
    const project = await getDirectorProject(user.id, id);
    if (!project) return errorJson('validation', 'project not found');

    const stories = await listDirectorStories(user.id, id);
    const queued: string[] = [];
    const skipped: { storyId: string; reason: string }[] = [];

    // Bound concurrency: dozens of episodes must fit within the route deadline.
    // Each episode retains the single-story active-export constraint and snapshot.
    const exportOne = async (story: (typeof stories)[number]) => {
      try {
        const created = await createDirectorExport(
          user.id,
          story.id,
          parsed.data
        );
        if (created === null || created === 'busy') {
          return {
            storyId: story.id,
            reason:
              created === 'busy'
                ? 'export already running'
                : 'nothing to export yet',
          };
        }
        const dispatched = await dispatchDirectorExport(created.exportId);
        if (!dispatched) {
          const { markDirectorExportFailed } = await import(
            '@/shared/models/director-export-status'
          );
          await markDirectorExportFailed(
            user.id,
            created.exportId,
            'dispatch failed'
          );
          return { storyId: story.id, reason: 'dispatch failed' };
        }
        return { storyId: story.id, reason: null };
      } catch (err) {
        if (
          err instanceof DirectorExportIncompleteError ||
          err instanceof DirectorQualityRequiredError
        ) {
          return { storyId: story.id, reason: err.message };
        }
        console.error('[api/director/projects/:id/export-all] episode failed', {
          storyId: story.id,
          err,
        });
        return { storyId: story.id, reason: 'episode export failed' };
      }
    };
    for (let offset = 0; offset < stories.length; offset += 4) {
      const results = await Promise.all(
        stories.slice(offset, offset + 4).map(exportOne)
      );
      for (const result of results) {
        if (result.reason === null) queued.push(result.storyId);
        else skipped.push({ storyId: result.storyId, reason: result.reason });
      }
    }

    return itemJson({ queued, skipped });
  } catch (err) {
    console.error('[api/director/projects/:id/export-all] failed', err);
    return errorJson('internal', 'series export failed');
  }
}
