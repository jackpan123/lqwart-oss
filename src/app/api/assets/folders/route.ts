/**
 * GET  /api/assets/folders —— Folders 视图与卡片 ⋮ `Move to Folder` 的数据源。
 * POST /api/assets/folders —— `Create New Folder` 弹窗(端点 8)。
 *
 * 公共 handler、这份重复由谁来守,见 labels/route.ts 的头注一(结论:抽出去
 * 就是授权步骤将来消失的地方;由 tests/bff/assets-taxonomy-route.test.ts 的
 * 同一张 `describe.each` 同时跑两族守住)。
 *
 * 归档与打标的差别不在这一层:文件夹是**单属**(一个资产只能在一个文件夹里,
 * 靠 (user_id, asset_id) 主键 + `ON CONFLICT DO UPDATE`),标签是 M:N。那件事
 * 全部发生在 models/asset-taxonomy.ts 的两张关联表上,定义表的 CRUD 两族确实
 * 一模一样。
 *
 * 删文件夹**不删资产**:关联行靠复合外键的 `ON DELETE CASCADE` 一起消失,里面
 * 的资产回落 Unsorted(`scope=unsorted` 立刻能看见)。这条由 PGlite 级测试钉,
 * 不在 BFF 层 —— 这里连一个 drizzle 表对象都没有 import。
 */
import { TaxonMutation } from '@/shared/contracts/asset-mutations';
import type { ErrorCode } from '@/shared/contracts/http-envelope';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { enforceMinIntervalRateLimit } from '@/shared/lib/rate-limit';
import {
  createAssetTaxon,
  listAssetTaxa,
  type TaxonWriteFailure,
} from '@/shared/models/asset-taxonomy';
import { getActiveOwner, getSignUser } from '@/shared/models/user';

/** 建行动作的最小间隔。 */
const CREATE_MIN_INTERVAL_MS = 1000;

/** 写面失败 → HTTP。与 labels 那张表逐条同构,理由见那边的注释。 */
const WRITE_FAILURE: Record<
  TaxonWriteFailure,
  { code: ErrorCode; message: string }
> = {
  duplicate_name: { code: 'conflict', message: 'folder name already exists' },
  limit_reached: { code: 'conflict', message: 'folder limit reached' },
  not_found: { code: 'not_found', message: 'folder not found' },
  invalid_name: { code: 'validation', message: 'invalid folder name' },
};

export async function GET() {
  try {
    const user = await getSignUser();
    if (!user) {
      return errorJson('unauthenticated', 'sign in required');
    }
    // 当前归属主体(团队工作区第二期):只影响卡上的 count 口径,定义行仍按人取。
    const owner = (await getActiveOwner()) ?? {
      ownerType: 'user' as const,
      ownerId: user.id,
    };

    return itemJson(
      await listAssetTaxa(user.id, 'folder', { ownerId: owner.ownerId })
    );
  } catch (err) {
    // 不退化成空数组:那会把故障伪装成「你还没建过任何文件夹」。
    console.error('[api/assets/folders] list failed', err);
    return errorJson('internal', 'folder list failed');
  }
}

export async function POST(request: Request) {
  try {
    const user = await getSignUser();
    if (!user) {
      return errorJson('unauthenticated', 'sign in required');
    }

    const raw: unknown = await request.json().catch(() => undefined);
    const parsed = TaxonMutation.safeParse(raw);
    if (!parsed.success) {
      return errorJson('validation', 'invalid folder name');
    }

    const limited = await enforceMinIntervalRateLimit(request, {
      intervalMs: CREATE_MIN_INTERVAL_MS,
      keyPrefix: 'assets-folders-create',
      extraKey: user.id,
    });
    if (limited) {
      const retryAfterSec = Number(limited.headers.get('retry-after')) || 0;
      return errorJson('rate_limited', 'too many folder writes, slow down', {
        retryable: true,
        ...(retryAfterSec > 0 ? { retryAfterMs: retryAfterSec * 1000 } : {}),
      });
    }

    const result = await createAssetTaxon(user.id, 'folder', parsed.data.name);
    if (!result.ok) {
      const failure = WRITE_FAILURE[result.reason];
      return errorJson(failure.code, failure.message, {
        details: { reason: result.reason },
      });
    }

    return itemJson(result.taxon);
  } catch (err) {
    console.error('[api/assets/folders] create failed', err);
    return errorJson('internal', 'folder create failed');
  }
}
