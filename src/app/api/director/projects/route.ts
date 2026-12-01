/**
 * GET /api/director/projects —— 入口页「Director Projects」卡片轨与
 * `/suite/director/projects` 全量页的数据源。project 只经由 story 提交面
 * 「裸建空项目」的提交面。
 *
 * ## 游标分页(2026-09-05 补)
 *
 * `limit`/`cursor` 两个查询参数,回 `{data,nextCursor,hasMore}`)。我们此前
 * 一次把全部倒给前端,首屏要等最后一张卡的封面算完才动。
 *
 * 两条设计约束:
 *   编辑器头的项目切换器还在用旧调用,不能被这次改动打到。
 * - 游标是 `updatedAt:id` 复合值,不是 offset。offset 在「翻页期间用户改了
 *   某个项目的名字」时会整体左移一格,表现为漏卡或重卡。
 *
 * 分页在**路由层**而不是 SQL 层做:`listDirectorProjects` 本来就一次取回
 * 该用户全部项目(硬顶 `DIRECTOR_PROJECT_MAX = 100`),它是 models 层的既有
 * 契约,这一批不动它。所以这里省的是**响应体与前端渲染量**,不是数据库工作
 * 量;超过 100 个项目的分页要等 models 层长出真游标(见返回值备注)。
 */
import { z } from 'zod';

import { DirectorProject } from '@/shared/contracts/director';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { listDirectorProjects } from '@/shared/models/director';
import { getSignUser } from '@/shared/models/user';

const ListEnvelope = z.object({
  projects: z.array(DirectorProject),
  /** 下一页游标;没有下一页时为 null。 */
  nextCursor: z.string().nullable(),
  hasMore: z.boolean(),
});

const MAX_LIMIT = 100;

function cursorOf(project: DirectorProject): string {
  return `${project.updatedAt}:${project.id}`;
}

/**
 * 「排在游标之后」的判据。列表按 `updatedAt desc, id desc` 排,所以
 * 「之后」= updatedAt 更小,或 updatedAt 相同而 id 字典序更小。
 */
function isAfterCursor(project: DirectorProject, cursor: string): boolean {
  const cut = cursor.indexOf(':');
  if (cut < 0) return true;
  const at = Number(cursor.slice(0, cut));
  const id = cursor.slice(cut + 1);
  if (!Number.isFinite(at)) return true;
  if (project.updatedAt !== at) return project.updatedAt < at;
  return project.id < id;
}

export async function GET(request: Request) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');

    const params = new URL(request.url).searchParams;
    const rawLimit = Number(params.get('limit'));
    const limit =
      Number.isFinite(rawLimit) && rawLimit > 0
        ? Math.min(MAX_LIMIT, Math.floor(rawLimit))
        : null;
    const cursor = params.get('cursor');

    const all = await listDirectorProjects(user.id);
    /*
     * models 层只按 updated_at 排,同一毫秒的两条相对次序是不定的 ——
     * 游标要靠这个次序做「之后」的判断,所以在这里补一个确定的次级键。
     */
    const sorted = [...all].sort(
      (a, b) =>
        b.updatedAt - a.updatedAt || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)
    );
    const remaining = cursor
      ? sorted.filter((project) => isAfterCursor(project, cursor))
      : sorted;

    if (limit === null) {
      // 旧调用方(项目切换器):一次给全,形状与从前一致 + 两个新字段。
      return itemJson(
        ListEnvelope.parse({
          projects: remaining,
          nextCursor: null,
          hasMore: false,
        })
      );
    }

    const projects = remaining.slice(0, limit);
    const hasMore = remaining.length > limit;
    return itemJson(
      ListEnvelope.parse({
        projects,
        nextCursor:
          hasMore && projects.length
            ? cursorOf(projects[projects.length - 1])
            : null,
        hasMore,
      })
    );
  } catch (err) {
    console.error('[api/director/projects] read failed', err);
    return errorJson('internal', 'project lookup failed');
  }
}
