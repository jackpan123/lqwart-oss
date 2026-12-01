/**
 * PATCH  /api/assets/labels/[id] —— 重命名。
 * DELETE /api/assets/labels/[id] —— 删标签(端点 7)。
 *
 * ## 一、删标签不删资产
 *
 * 关联行(`asset_label_link`)靠复合外键 `(label_id,user_id) → asset_label
 * (id,user_id)` 的 `ON DELETE CASCADE` 一起消失,`media_asset` 一行不动 ——
 * 用户看到的是「这批图少了一个标签」,不是「这批图没了」。所以这个 handler
 * 里没有任何 drizzle 表对象,连级联都不是它写的。
 *
 * 模型层每条读写的 WHERE 都带 `user_id`,别人的 id 一律落到 `not_found`,与
 * 「这个 id 压根不存在」走同一条返回路径、同一条 message、同一个状态码。分开
 * 报会告诉调用方「这个标签存在但不属于你」,那是一条存在性探针。
 *
 * ## 三、纯大小写改名不是重名
 *
 * `Studio → studio` 的 `name_key` 没变,模型层据此跳过判重 —— 否则用户会被
 * 告知「名字已存在」,而那个名字正是他要改的这一个。判重键的归一化在 TS 里
 * 做(`taxonNameKey`),不在 SQL 里 `lower()`:两方言的 `lower()` 对非 ASCII
 * 结果不同,而 e2e 恰好一条 pg 车道一条 sqlite 车道。
 *
 * ## 四、限流的窗口是「每条标签一个」
 *
 * `rate-limit.ts` 的 `buildKey` 含 pathname,而这里的 pathname 带着 id ——
 * 于是改 A 和改 B 各占各的窗。这是可以接受的:真正需要一个全局窗的是**建行**
 * 那条路径(POST /api/assets/labels,pathname 固定),而改名/删除动的是已经
 * 存在的行,刷它刷不出新数据。
 *
 * labels/route.ts 头注一。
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

/** 写面失败 → HTTP。总表,少一个键就编译不过;理由见 labels/route.ts。 */
const WRITE_FAILURE: Record<
  TaxonWriteFailure,
  { code: ErrorCode; message: string }
> = {
  duplicate_name: { code: 'conflict', message: 'label name already exists' },
  limit_reached: { code: 'conflict', message: 'label limit reached' },
  not_found: { code: 'not_found', message: 'label not found' },
  invalid_name: { code: 'validation', message: 'invalid label name' },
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
      return errorJson('validation', 'invalid label name');
    }

    const limited = await enforceMinIntervalRateLimit(request, {
      intervalMs: MUTATE_MIN_INTERVAL_MS,
      keyPrefix: 'assets-labels-mutate',
      extraKey: user.id,
    });
    if (limited) {
      const retryAfterSec = Number(limited.headers.get('retry-after')) || 0;
      return errorJson('rate_limited', 'too many label writes, slow down', {
        retryable: true,
        ...(retryAfterSec > 0 ? { retryAfterMs: retryAfterSec * 1000 } : {}),
      });
    }

    const { id } = await params;
    const result = await renameAssetTaxon(
      user.id,
      'label',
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
    console.error('[api/assets/labels/:id] rename failed', err);
    return errorJson('internal', 'label rename failed');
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
      keyPrefix: 'assets-labels-mutate',
      extraKey: user.id,
    });
    if (limited) {
      const retryAfterSec = Number(limited.headers.get('retry-after')) || 0;
      return errorJson('rate_limited', 'too many label writes, slow down', {
        retryable: true,
        ...(retryAfterSec > 0 ? { retryAfterMs: retryAfterSec * 1000 } : {}),
      });
    }

    const { id } = await params;
    const result = await deleteAssetTaxon(user.id, 'label', id);
    if (!result.ok) {
      const failure = WRITE_FAILURE[result.reason];
      return errorJson(failure.code, failure.message, {
        details: { reason: result.reason },
      });
    }

    // 只回 id:调用方据此从本地列表里摘掉那一条,不需要再取一次全量。
    return itemJson({ id: result.id });
  } catch (err) {
    console.error('[api/assets/labels/:id] delete failed', err);
    return errorJson('internal', 'label delete failed');
  }
}
