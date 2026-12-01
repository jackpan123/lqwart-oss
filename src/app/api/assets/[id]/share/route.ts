/**
 * GET / PUT /api/assets/[id]/share —— 详情弹层 `↗` 那个三档菜单的读写端点。
 *
 * PUT 而不是 POST:收的是**绝对目标态**(`visibility`),重放 N 次 ≡ 1 次,
 * 与 /api/assets/batch 的四个动作同一纪律。
 *
 * 越权与不存在同回 404 同 message(与 /api/assets/[id] 同纪律,不给存在性
 * 探针留缝);属主判据在模型层,本文件零 SQL。注意分享的判据比别处**更严**:
 */
import {
  AssetShareInput,
  AssetShareState,
} from '@/shared/contracts/asset-actions';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { getAssetShare, setAssetShare } from '@/shared/models/asset-share';
import { getSignUser } from '@/shared/models/user';

const NOT_FOUND_MESSAGE = 'asset not found';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');

    const { id } = await params;
    const state = await getAssetShare(user.id, id);
    if (!state) return errorJson('not_found', NOT_FOUND_MESSAGE);

    return itemJson(AssetShareState.parse(state));
  } catch (err) {
    console.error('[api/assets/:id/share] read failed', err);
    return errorJson('internal', 'share lookup failed');
  }
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');

    const parsed = AssetShareInput.safeParse(await request.json());
    if (!parsed.success) {
      return errorJson('validation', 'invalid share visibility');
    }

    const { id } = await params;
    const state = await setAssetShare(user.id, id, parsed.data.visibility);
    if (!state) return errorJson('not_found', NOT_FOUND_MESSAGE);

    return itemJson(AssetShareState.parse(state));
  } catch (err) {
    console.error('[api/assets/:id/share] write failed', err);
    return errorJson('internal', 'share update failed');
  }
}
