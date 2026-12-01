/**
 * GET /api/director/stories/[id]/tasks —— 画布「任务列表」浮窗:本 story 名下
 */
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { listDirectorStoryTasks } from '@/shared/models/director-story-tasks';
import { getSignUser } from '@/shared/models/user';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');
    const { id } = await params;
    return itemJson({ tasks: await listDirectorStoryTasks(user.id, id) });
  } catch (err) {
    console.error('[api/director/stories/:id/tasks] get failed', err);
    return errorJson('internal', 'task list failed');
  }
}
