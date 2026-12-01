/**
 * `/api/director/projects/[id]/episodes` —— Series 多集连载(0107,ADR 0008)。
 *
 * - `GET`:一部剧的全部存活集(含未编号的单体片),按 season/episode 升序,
 *   每集附镜头进度、最新导出状态与封面。
 * - `POST`:建下一集 —— 集号在 project 行锁内 max+1,继承上一集的画幅/
 *   渲染档锁与实体绑定;集级 brief(series bible + 近 3 集 recap + 上集钩子
 *   owner 拍板的产品差异化方向(ADR 0008),不适用 ADR 0007 的 parity 字面
 *   要求。
 */
import { z } from 'zod';

import {
  DirectorEpisodeCreateInput,
  DirectorEpisodeList,
  DirectorProject,
  DirectorStory,
} from '@/shared/contracts/director';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { directorSeriesPlan } from '@/shared/lib/director-series-plan';
import {
  createDirectorEpisode,
  DirectorSeriesPlanCompleteError,
  getDirectorProject,
  listDirectorEpisodes,
} from '@/shared/models/director';
import { getDirectorSeriesDocForUser } from '@/shared/models/director-series-doc';
import { getSignUser } from '@/shared/models/user';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');

    const { id } = await params;
    const episodes = await listDirectorEpisodes(user.id, id);
    if (!episodes) return errorJson('validation', 'project not found');

    const [project, doc] = await Promise.all([
      getDirectorProject(user.id, id),
      getDirectorSeriesDocForUser(user.id, id),
    ]);
    return itemJson(
      DirectorEpisodeList.parse({
        items: episodes,
        project,
        plan: doc
          ? directorSeriesPlan({ ...doc, parsedJson: doc.parsed })
          : null,
      })
    );
  } catch (err) {
    console.error('[api/director/projects/:id/episodes] list failed', err);
    return errorJson('internal', 'episode list failed');
  }
}

const CreateEnvelope = z.object({
  project: DirectorProject,
  story: DirectorStory,
});

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');

    const parsed = DirectorEpisodeCreateInput.safeParse(
      await request.json().catch(() => ({}))
    );
    if (!parsed.success) {
      return errorJson('validation', 'invalid episode input');
    }

    const { id } = await params;
    const created = await createDirectorEpisode(user.id, id, parsed.data);
    if (!created) return errorJson('validation', 'project not found');

    return itemJson(CreateEnvelope.parse(created));
  } catch (err) {
    if (err instanceof DirectorSeriesPlanCompleteError) {
      return errorJson('validation', err.message);
    }
    console.error('[api/director/projects/:id/episodes] create failed', err);
    return errorJson('internal', 'episode create failed');
  }
}
