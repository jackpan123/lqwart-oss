import { respData, respErr } from '@/shared/lib/resp';
import { getUserInfo } from '@/shared/models/user';
import {
  WorkspaceCreditsError,
  getWorkspaceCreditsView,
  transferWorkspaceCredits,
} from '@/shared/models/workspace-credits';

/**
 * 工作区积分池(团队工作区第二期):
 * - GET ?organizationId=  → { role, workspace: 三口径, personal: 三口径 }
 * - POST { organizationId, credits, direction: 'in' | 'out' } → 划拨
 * 权限在模型层判(划入 owner/admin,划出 owner);非成员一律 403。
 */
export async function GET(req: Request) {
  try {
    const user = await getUserInfo();
    if (!user) return respErr('no auth, please sign in');
    const organizationId = new URL(req.url).searchParams.get('organizationId');
    if (!organizationId) return respErr('organizationId required');
    const view = await getWorkspaceCreditsView({
      userId: user.id,
      organizationId,
    });
    return respData(view);
  } catch (e) {
    if (e instanceof WorkspaceCreditsError) return respErr(e.code);
    console.error('get workspace credits failed:', e);
    return respErr('get workspace credits failed');
  }
}

export async function POST(req: Request) {
  try {
    const user = await getUserInfo();
    if (!user) return respErr('no auth, please sign in');
    const body = (await req.json().catch(() => ({}))) as {
      organizationId?: string;
      credits?: number;
      direction?: 'in' | 'out';
    };
    const organizationId = String(body.organizationId || '');
    const credits = Number(body.credits);
    const direction = body.direction === 'out' ? 'out' : 'in';
    if (!organizationId) return respErr('organizationId required');
    const result = await transferWorkspaceCredits({
      actor: { id: user.id, email: user.email },
      organizationId,
      credits,
      direction,
    });
    return respData(result);
  } catch (e) {
    if (e instanceof WorkspaceCreditsError) return respErr(e.code);
    console.error('transfer workspace credits failed:', e);
    return respErr('transfer workspace credits failed');
  }
}
