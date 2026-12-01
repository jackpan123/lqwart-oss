/**
 * GET /api/admin/providers/status —— 供应商凭据/适配器状态(ADR 0006 §2.2)。
 *
 * 代理 platform-api /rpc/providers.status;响应只含 env 变量名与
 * configured 布尔,**密钥值永不出上游进程**。管理端渲染「缺 X_API_KEY,
 * 去 Secret Manager 补」。
 */
import { PERMISSIONS } from '@/core/rbac';
import { getProvidersStatus } from '@/shared/lib/platform-client';
import { respData, respErr } from '@/shared/lib/resp';
import { getUserInfo } from '@/shared/models/user';
import { hasPermission } from '@/shared/services/rbac';

export async function GET() {
  try {
    const user = await getUserInfo();
    if (!user) {
      return respErr('no auth, please sign in');
    }
    if (!(await hasPermission(user.id, PERMISSIONS.PROVIDERS_READ))) {
      return respErr('permission denied');
    }
    const status = await getProvidersStatus();
    return respData(status);
  } catch (e) {
    console.error('[api/admin/providers/status] failed', e);
    return respErr('providers status probe failed');
  }
}
