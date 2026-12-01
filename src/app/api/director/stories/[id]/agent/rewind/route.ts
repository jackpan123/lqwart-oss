/**
 * 「重新选择，从此处开始新创作」):回到某张阶段卡,之后的对话软隐藏、卡重新
 * 可选。有回合/制作在跑时 409;已花的积分与已生成的素材不回滚。
 */
import { z } from 'zod';

import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import {
  ensureDirectorAgentSession,
  getDirectorAgentSessionById,
  rewindDirectorAgentSession,
} from '@/shared/models/director-agent';
import { getSignUser } from '@/shared/models/user';

const RewindBody = z.object({
  askId: z.string().min(1).max(200),
  sessionId: z.string().min(1).max(100).optional(),
});

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');
    const parsed = RewindBody.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return errorJson('validation', 'askId required');
    const { id } = await params;
    const session = parsed.data.sessionId
      ? await getDirectorAgentSessionById(user.id, parsed.data.sessionId)
      : await ensureDirectorAgentSession(user.id, id);
    if (!session || session.storyId !== id || session.status !== 'active')
      return errorJson('validation', 'story not found');
    const result = await rewindDirectorAgentSession(
      user.id,
      session.id,
      parsed.data.askId
    );
    if (result.outcome === 'busy') {
      return errorJson('conflict', 'the director is still working');
    }
    if (result.outcome === 'not_found') {
      return errorJson('validation', 'card not found');
    }
    return itemJson({ rewound: result.rewound });
  } catch (err) {
    console.error('[api/director/stories/:id/agent/rewind] post', err);
    return errorJson('internal', 'rewind failed');
  }
}
