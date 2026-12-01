/**
 * POST /api/admin/runtime-catalog/revalidate —— 手动打掉运行时快照缓存。
 *
 * 常规路径上不需要它:改路由/改覆盖的管理端点写完就自己失效了。留这个口子是给
 * 两类**绕过管理面**的变更:直接跑迁移插了新价/新模型行,或发了一版新的编译
 * 产物 —— 那两种情况没有任何写入经过我们的端点,快照会一直挂到 60 秒 TTL 到期,
 * 而运维手上没有别的手段能确认「现在线上到底是哪一版」。
 *
 * 与其他管理端点同一套闸:登录 + `admin.providers.write`。
 *
 * body: { toolId?: 'create-video' } —— 缺省只打全局标签;给了工具则连它那条
 * 工具/版本专属标签一起打。**不认**别的 toolId:一期只编译了这一个面,收一个
 * 不存在的面名却回 ok,等于让运维以为自己刚刷新了什么。
 */
import { PERMISSIONS } from '@/core/rbac';
import { respData, respErr } from '@/shared/lib/resp';
import {
  invalidateRuntimeCatalog,
  type RuntimeCatalogToolId,
} from '@/shared/models/runtime-catalog';
import { getUserInfo } from '@/shared/models/user';
import { hasPermission } from '@/shared/services/rbac';

const KNOWN_TOOL_IDS: readonly string[] = [
  'create-video',
] satisfies readonly RuntimeCatalogToolId[];

/** 类型守卫而不是断言:body 是外部输入,断言只会把错值原样喂给下游。 */
function isKnownToolId(value: unknown): value is RuntimeCatalogToolId {
  return typeof value === 'string' && KNOWN_TOOL_IDS.includes(value);
}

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
      toolId?: string;
    };
    const toolId = body.toolId;
    if (toolId !== undefined && !isKnownToolId(toolId)) {
      return respErr(`unknown toolId: ${toolId}`);
    }

    invalidateRuntimeCatalog(toolId);
    return respData({ ok: true, toolId: toolId ?? null });
  } catch (e) {
    console.error('[api/admin/runtime-catalog/revalidate] failed', e);
    return respErr('runtime catalog revalidation failed');
  }
}
