/**
 * GET /api/director/stories/[id]/board —— 编辑器一次取整个故事板
 * (story + scenes → shots → versions)。空板自动播种 SCENE 1 + 空镜头
 */
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import {
  ensureDirectorBoardSeed,
  getDirectorBoard,
} from '@/shared/models/director-board';
import { getSignUser } from '@/shared/models/user';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');

    const { id } = await params;
    await ensureDirectorBoardSeed(user.id, id);
    const board = await getDirectorBoard(user.id, id);
    if (!board) return errorJson('validation', 'story not found');

    return itemJson(board);
  } catch (err) {
    console.error('[api/director/stories/:id/board] get failed', err);
    return errorJson('internal', 'board load failed');
  }
}
