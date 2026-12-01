/**
 * GET  /api/ori/sessions —— 会话列表(左上角切换器)。
 * POST /api/ori/sessions —— 显式建一条空会话。
 *
 * 发出第一条消息才建、地址才变成 /suite/chat/{id}。所以页面不调 POST ——
 * 它留给「New chat 按钮在已有会话里显式开一条」这类场景,以及批③ 发消息
 * 路由的懒创建。
 */
import { z } from 'zod';

import { AgentBrainModelId } from '@/shared/contracts/agent-chat';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { createOriSession, listOriSessions } from '@/shared/models/ori-session';
import { getSignUser } from '@/shared/models/user';

const ListQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).optional(),
  /** 游标 = 上一页最后一行的 lastActivityAt(毫秒)。 */
  before: z.coerce.number().int().positive().optional(),
});

const CreateInput = z
  .object({
    agentModel: AgentBrainModelId.optional(),
    autoModeEnabled: z.boolean().optional(),
  })
  .optional();

export async function GET(request: Request) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');

    const url = new URL(request.url);
    const parsed = ListQuery.safeParse({
      limit: url.searchParams.get('limit') ?? undefined,
      before: url.searchParams.get('before') ?? undefined,
    });
    if (!parsed.success) return errorJson('validation', 'invalid query');

    const sessions = await listOriSessions(user.id, parsed.data);
    return itemJson({ sessions });
  } catch (err) {
    console.error('[api/ori/sessions] GET failed', err);
    return errorJson('internal', 'list failed');
  }
}

export async function POST(request: Request) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');

    const parsed = CreateInput.safeParse(
      await request.json().catch(() => undefined)
    );
    if (!parsed.success) return errorJson('validation', 'invalid input');

    const session = await createOriSession(user.id, parsed.data);
    if (!session) return errorJson('internal', 'create failed');

    return itemJson(session);
  } catch (err) {
    console.error('[api/ori/sessions] POST failed', err);
    return errorJson('internal', 'create failed');
  }
}
