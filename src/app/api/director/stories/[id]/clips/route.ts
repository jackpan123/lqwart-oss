/**
 * GET/POST /api/director/stories/[id]/clips —— 时间线读写(P5a)。
 * GET 全量按轨返回;POST 建 clip(track/kind 配对在契约 refine 校验)。
 */
import { DirectorClipCreateInput } from '@/shared/contracts/director';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import {
  createDirectorClip,
  listDirectorClips,
} from '@/shared/models/director-clip';
import { getSignUser } from '@/shared/models/user';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');
    const { id } = await params;
    const clips = await listDirectorClips(user.id, id);
    if (!clips) return errorJson('validation', 'story not found');
    return itemJson({ clips });
  } catch (err) {
    console.error('[api/director/stories/:id/clips] get failed', err);
    return errorJson('internal', 'clips load failed');
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');
    const parsed = DirectorClipCreateInput.safeParse(await request.json());
    if (!parsed.success) {
      return errorJson('validation', 'invalid clip input');
    }
    const { id } = await params;
    const clipId = await createDirectorClip(user.id, id, parsed.data);
    if (!clipId) {
      return errorJson('validation', 'story not found or limit reached');
    }
    return itemJson({ clipId });
  } catch (err) {
    console.error('[api/director/stories/:id/clips] create failed', err);
    return errorJson('internal', 'clip create failed');
  }
}
