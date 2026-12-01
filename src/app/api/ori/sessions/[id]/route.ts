/**
 * GET    /api/ori/sessions/[id]        —— 会话快照(会话 + 按 seq 重放)。
 * PATCH  /api/ori/sessions/[id]        —— 改名 / 换模型 / Ask-Auto。
 * DELETE /api/ori/sessions/[id]        —— 软删(产物留在资产库)。
 *
 * 快照的 `?after=` 与 Director 同一语义:>0 即只回该 seq 之后的事件,
 * 客户端按 seq 去重合并 —— 回合直播的 1.2s 轮询走的就是它。
 */
import { z } from 'zod';

import { OriSessionPatchInput } from '@/shared/contracts/ori';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { getAllConfigs } from '@/shared/models/config';
import { reconcileOriGenerations } from '@/shared/models/ori-generation';
import {
  deleteOriSession,
  getOriSession,
  listOriEvents,
  updateOriSession,
} from '@/shared/models/ori-session';
import { getSignUser } from '@/shared/models/user';

const AfterQuery = z.coerce.number().int().min(0).max(2_147_483_647);

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');

    const { id } = await params;
    const session = await getOriSession(user.id, id);
    if (!session) return errorJson('validation', 'session not found');

    const url = new URL(request.url);
    const rawAfter = url.searchParams.get('after');
    /* 夹到 int4 上限:超界的 after 会让 Postgres 直接报错而不是回空。 */
    const parsedAfter =
      rawAfter === null ? null : AfterQuery.safeParse(rawAfter);
    if (parsedAfter && !parsedAfter.success) {
      return errorJson('validation', 'invalid cursor');
    }
    const after = parsedAfter?.success ? parsedAfter.data : 0;

    /*
     * 断线补账:只在**首次装载**(after=0)时跑,不在回合内那 1.2s 的增量
     * 轮询里跑 —— 后者一分钟就是 50 次,而补账要扫本会话的在途单。
     *
     * 为什么需要它:追单格是客户端订 `/api/jobs/[id]/events` 看的,关掉
     * 标签页就没人接终态。不补账的话,重开这条会话时那张卡会永远停在
     * 「生成中」,而单其实早就出图或失败了。
     * 失败不阻断快照:补不上账最多是卡片状态旧,读面不该因此 500。
     */
    if (after === 0) {
      await reconcileOriGenerations(user.id, id).catch((err: unknown) => {
        console.warn('[api/ori/sessions/:id] reconcile failed', err);
        return 0;
      });
    }

    const events = await listOriEvents(user.id, id, after);

    /* configured = 大脑是否已配(未配时前端输入框禁用带提示,不装假功能)。 */
    const configs = await getAllConfigs();
    const configured = Boolean(configs.openrouter_api_key);

    return itemJson({ session, events, configured });
  } catch (err) {
    console.error('[api/ori/sessions/:id] GET failed', err);
    return errorJson('internal', 'snapshot failed');
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');

    const parsed = OriSessionPatchInput.safeParse(
      await request.json().catch(() => null)
    );
    if (!parsed.success)
      return errorJson('validation', 'invalid session patch');

    const { id } = await params;
    const session = await updateOriSession(user.id, id, {
      title: parsed.data.title,
      agentModel: parsed.data.agentModel,
      /*
       * 只收 enabled,level/gatePolicy 服务端归一化 —— gate 细粒度是后续
       * 批次的事,不让前端提前伪造粒度(Director 路由同款纪律)。
       */
      autoMode:
        parsed.data.autoMode !== undefined
          ? {
              enabled: parsed.data.autoMode.enabled,
              level: 'full',
              gatePolicy: parsed.data.autoMode.enabled
                ? { soft: 'auto_approve', credit: 'auto_approve' }
                : { soft: 'ask', credit: 'ask' },
            }
          : undefined,
    });
    if (!session) return errorJson('validation', 'session not found');

    return itemJson(session);
  } catch (err) {
    console.error('[api/ori/sessions/:id] PATCH failed', err);
    return errorJson('internal', 'update failed');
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
    const ok = await deleteOriSession(user.id, id);
    if (!ok) return errorJson('validation', 'session not found');

    return itemJson({ id });
  } catch (err) {
    console.error('[api/ori/sessions/:id] DELETE failed', err);
    return errorJson('internal', 'delete failed');
  }
}
