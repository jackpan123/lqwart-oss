/**
 * POST/DELETE /api/admin/providers/overrides —— tool 级供应商覆盖
 * (ADR 0006 §2.1):「换一个 tool 的供应商,其他 tool 不动」的管理面。
 *
 * POST body: { toolSlug, canonicalModelId, providerSlug? }
 *   providerSlug 缺省/空 = 删除覆盖,回到模型默认路由。
 * DELETE query: ?id=<override row id>
 *
 * 两条写成功的分支都紧接着打掉运行时名录快照缓存(Task 7)—— 覆盖决定「这个
 * tool 用哪家供应商」,它变了而快照没变,面板就会按旧的可选性摆卡,最长 60 秒
 * 无人察觉。失效抛了则整个响应变成错误(外层 catch 接住):写成功但缓存没清却
 * 回 ok,运维会以为新配置已经生效。两个动作都是幂等的,报错后重放安全。
 */
import { PERMISSIONS } from '@/core/rbac';
import { respData, respErr } from '@/shared/lib/resp';
import {
  deleteToolOverride,
  upsertToolOverride,
} from '@/shared/models/provider-admin';
import { invalidateRuntimeCatalog } from '@/shared/models/runtime-catalog';
import { getUserInfo } from '@/shared/models/user';
import { hasPermission } from '@/shared/services/rbac';

export async function POST(req: Request) {
  try {
    const user = await getUserInfo();
    if (!user) {
      return respErr('no auth, please sign in');
    }
    if (!(await hasPermission(user.id, PERMISSIONS.PROVIDERS_WRITE))) {
      return respErr('permission denied');
    }

    const body = (await req.json().catch(() => ({}))) as {
      toolSlug?: string;
      canonicalModelId?: string;
      providerSlug?: string;
    };
    if (!body.toolSlug || !body.canonicalModelId) {
      return respErr('toolSlug and canonicalModelId required');
    }
    await upsertToolOverride({
      toolSlug: body.toolSlug,
      canonicalModelId: body.canonicalModelId,
      providerSlug: body.providerSlug,
    });
    invalidateRuntimeCatalog();
    return respData({ ok: true });
  } catch (e) {
    console.error('[api/admin/providers/overrides] upsert failed', e);
    return respErr('tool override upsert failed');
  }
}

export async function DELETE(req: Request) {
  try {
    const user = await getUserInfo();
    if (!user) {
      return respErr('no auth, please sign in');
    }
    if (!(await hasPermission(user.id, PERMISSIONS.PROVIDERS_WRITE))) {
      return respErr('permission denied');
    }

    const url = new URL(req.url);
    const id = url.searchParams.get('id');
    if (!id) {
      return respErr('id required');
    }
    await deleteToolOverride(id);
    invalidateRuntimeCatalog();
    return respData({ ok: true });
  } catch (e) {
    console.error('[api/admin/providers/overrides] delete failed', e);
    return respErr('tool override delete failed');
  }
}
