/**
 * PATCH  /api/assets/folders/[id] —— 重命名。
 * DELETE /api/assets/folders/[id] —— 删文件夹(端点 9)。
 *
 * ## 删文件夹之后资产去哪了
 *
 * 回 Unsorted。归属行(`asset_folder_item`)靠复合外键
 * `(folder_id,user_id) → asset_folder(id,user_id)` 的 `ON DELETE CASCADE`
 * 一起消失,而「Unsorted」的语义**就是没有这一行** —— 所以资产会立刻重新出现
 * 在 `?scope=unsorted` 里,`media_asset` 一行不动。这也是为什么移出文件夹走
 * DELETE 而不是留一行 `folder_id=null`:多一种表示法就多一处要对齐。
 *
 * 这条「删完必须能在 unsorted 里看见」是 PGlite 级断言(要真的跑级联),不在
 * BFF 测试里 —— 本文件连一个 drizzle 表对象都没有 import,级联不是它写的。
 *
 * 其余三条(越权与不存在同形、纯大小写改名不算重名、限流窗口按 id 分)与
 */
import { TaxonMutation } from '@/shared/contracts/asset-mutations';
import type { ErrorCode } from '@/shared/contracts/http-envelope';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { enforceMinIntervalRateLimit } from '@/shared/lib/rate-limit';
import {
  deleteAssetTaxon,
  renameAssetTaxon,
  type TaxonWriteFailure,
} from '@/shared/models/asset-taxonomy';
import { getSignUser } from '@/shared/models/user';

/** 改已有行的最小间隔(比建行那条松一档:它刷不出新数据)。 */
const MUTATE_MIN_INTERVAL_MS = 500;

/** 写面失败 → HTTP。与 labels 那张表逐条同构。 */
const WRITE_FAILURE: Record<
  TaxonWriteFailure,
  { code: ErrorCode; message: string }
> = {
  duplicate_name: { code: 'conflict', message: 'folder name already exists' },
  limit_reached: { code: 'conflict', message: 'folder limit reached' },
  not_found: { code: 'not_found', message: 'folder not found' },
  invalid_name: { code: 'validation', message: 'invalid folder name' },
};

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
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
      intervalMs: MUTATE_MIN_INTERVAL_MS,
      keyPrefix: 'assets-folders-mutate',
      extraKey: user.id,
    });
    if (limited) {
      const retryAfterSec = Number(limited.headers.get('retry-after')) || 0;
      return errorJson('rate_limited', 'too many folder writes, slow down', {
        retryable: true,
        ...(retryAfterSec > 0 ? { retryAfterMs: retryAfterSec * 1000 } : {}),
      });
    }

    const { id } = await params;
    const result = await renameAssetTaxon(
      user.id,
      'folder',
      id,
      parsed.data.name
    );
    if (!result.ok) {
      const failure = WRITE_FAILURE[result.reason];
      return errorJson(failure.code, failure.message, {
        details: { reason: result.reason },
      });
    }

    return itemJson(result.taxon);
  } catch (err) {
    console.error('[api/assets/folders/:id] rename failed', err);
    return errorJson('internal', 'folder rename failed');
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) {
      return errorJson('unauthenticated', 'sign in required');
    }

    // DELETE 没有 body,五段骨架里的 zod 那一段天然为空,限流直接接在鉴权后。
    const limited = await enforceMinIntervalRateLimit(request, {
      intervalMs: MUTATE_MIN_INTERVAL_MS,
      keyPrefix: 'assets-folders-mutate',
      extraKey: user.id,
    });
    if (limited) {
      const retryAfterSec = Number(limited.headers.get('retry-after')) || 0;
      return errorJson('rate_limited', 'too many folder writes, slow down', {
        retryable: true,
        ...(retryAfterSec > 0 ? { retryAfterMs: retryAfterSec * 1000 } : {}),
      });
    }

    const { id } = await params;
    const result = await deleteAssetTaxon(user.id, 'folder', id);
    if (!result.ok) {
      const failure = WRITE_FAILURE[result.reason];
      return errorJson(failure.code, failure.message, {
        details: { reason: result.reason },
      });
    }

    // 只回 id:调用方据此从本地列表里摘掉那一条,不需要再取一次全量。
    return itemJson({ id: result.id });
  } catch (err) {
    console.error('[api/assets/folders/:id] delete failed', err);
    return errorJson('internal', 'folder delete failed');
  }
}
