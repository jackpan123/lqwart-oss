/**
 * PATCH /api/admin/providers/routes —— 模型路由管理(ADR 0006 §2.3)。
 *
 * 换供应商 = 改 route.enabled/priority(数据操作,零发版);路由行 upsert 供
 * 「给模型新增一家供应商」使用。**只动注册表,永不碰密钥、不改价。**
 *
 * body: { action: 'set-enabled' | 'set-priority' | 'upsert' | 'delete', ... }
 *   set-enabled: { id, enabled }
 *   set-priority: { id, priority }
 *   upsert: { canonicalModelId, providerSlug, providerModelId, priority,
 *             enabled, constraints? }
 *   delete: { id }
 *
 * 每条**写成功**的分支都紧接着打掉运行时名录快照缓存(Task 7):快照缓存 60 秒,
 * 少打这一下,管理面回「保存成功」而线上继续按旧路由摆卡 —— 没有报错,只有用户
 * 点到一个内核会拒的模型。失效本身抛了则整个响应变成错误(外层 catch 接住):
 * 「写了但缓存没清」如果回 ok,运维就会以为新配置已经生效,那比写失败更危险。
 * 四个动作(enabled/priority/upsert/delete)都是幂等的绝对态写,报错后重放安全。
 */
import { PERMISSIONS } from '@/core/rbac';
import { respData, respErr } from '@/shared/lib/resp';
import {
  deleteModelRoute,
  setRouteEnabled,
  setRoutePriority,
  upsertModelRoute,
} from '@/shared/models/provider-admin';
import { invalidateRuntimeCatalog } from '@/shared/models/runtime-catalog';
import { getUserInfo } from '@/shared/models/user';
import { hasPermission } from '@/shared/services/rbac';

export async function PATCH(req: Request) {
  try {
    const user = await getUserInfo();
    if (!user) {
      return respErr('no auth, please sign in');
    }
    if (!(await hasPermission(user.id, PERMISSIONS.PROVIDERS_WRITE))) {
      return respErr('permission denied');
    }

    const body = (await req.json().catch(() => ({}))) as {
      action?: string;
      id?: string;
      enabled?: boolean;
      priority?: number;
      canonicalModelId?: string;
      providerSlug?: string;
      providerModelId?: string;
      constraints?: string | null;
    };

    switch (body.action) {
      case 'set-enabled': {
        if (!body.id || typeof body.enabled !== 'boolean') {
          return respErr('set-enabled requires id and enabled');
        }
        await setRouteEnabled(body.id, body.enabled);
        invalidateRuntimeCatalog();
        return respData({ ok: true });
      }
      case 'set-priority': {
        if (!body.id || !Number.isInteger(body.priority)) {
          return respErr('set-priority requires id and integer priority');
        }
        await setRoutePriority(body.id, body.priority as number);
        invalidateRuntimeCatalog();
        return respData({ ok: true });
      }
      case 'upsert': {
        if (
          !body.canonicalModelId ||
          !body.providerSlug ||
          !body.providerModelId ||
          !Number.isInteger(body.priority)
        ) {
          return respErr(
            'upsert requires canonicalModelId, providerSlug, providerModelId and integer priority'
          );
        }
        const id = await upsertModelRoute({
          canonicalModelId: body.canonicalModelId,
          providerSlug: body.providerSlug,
          providerModelId: body.providerModelId,
          priority: body.priority as number,
          enabled: body.enabled ?? true,
          constraints: body.constraints,
        });
        invalidateRuntimeCatalog();
        return respData({ ok: true, id });
      }
      case 'delete': {
        if (!body.id) {
          return respErr('delete requires id');
        }
        await deleteModelRoute(body.id);
        invalidateRuntimeCatalog();
        return respData({ ok: true });
      }
      default:
        return respErr('unknown action');
    }
  } catch (e) {
    console.error('[api/admin/providers/routes] failed', e);
    return respErr(
      e instanceof Error && e.message.includes('constraints')
        ? e.message
        : 'provider route mutation failed'
    );
  }
}
