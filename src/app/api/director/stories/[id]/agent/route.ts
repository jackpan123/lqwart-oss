/**
 * GET /api/director/stories/[id]/agent —— agent 会话快照(P4a)。
 *
 * ensure 活跃会话(无则建,默认 Check with me first + claude-sonnet-5.5)+ 按 seq
 * 重放事件(?after= 续拉)。P4a 只有读面;发消息/跑 agent 环随 P4b 的
 * OpenRouter 工具环落地(生产侧还缺 openrouter_api_key,已提醒 owner)。
 */
import { DirectorAgentSnapshot } from '@/shared/contracts/director';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import {
  ensureDirectorAgentSession,
  getDirectorAgentSessionById,
  listDirectorAgentEvents,
} from '@/shared/models/director-agent';
import { getDirectorAgentConfig } from '@/shared/models/director-agent-turn';
import { getSignUser } from '@/shared/models/user';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');

    const { id } = await params;
    const url = new URL(request.url);
    const selected = url.searchParams.get('sessionId');
    const session = selected
      ? await getDirectorAgentSessionById(user.id, selected)
      : await ensureDirectorAgentSession(user.id, id);
    if (!session || session.storyId !== id || session.status !== 'active')
      return errorJson('validation', 'story not found');

    const afterRaw = Number(url.searchParams.get('after'));
    // 上限夹到 int4(seq 列型):超界的 bind 参数会让 PG 直接抛错变 500
    // (对抗审查实证);seq 本身到不了 int4 顶,夹住只影响敌意输入。
    // 首次装载(after 缺省)取**尾部**窗口:list 是升序分页,从 0 起会
    // 拿到最老一页,长会话打开只见旧史(审查实锤)—— 按 lastSeq 倒推。
    const after =
      Number.isFinite(afterRaw) && afterRaw > 0
        ? Math.min(Math.floor(afterRaw), 2147483647)
        : Math.max(0, session.lastSeq - 500);
    const [events, config] = await Promise.all([
      listDirectorAgentEvents(user.id, session.id, after),
      getDirectorAgentConfig(),
    ]);

    return itemJson(
      DirectorAgentSnapshot.parse({
        session,
        events,
        configured: Boolean(config),
      })
    );
  } catch (err) {
    console.error('[api/director/stories/:id/agent] get failed', err);
    return errorJson('internal', 'agent snapshot failed');
  }
}
