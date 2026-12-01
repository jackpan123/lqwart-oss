/**
 * GET  /api/assets/labels —— Labels 视图与卡片 ⋮ 菜单里那份选择器的数据源。
 * POST /api/assets/labels —— `Create New Label` 弹窗(端点 6)。
 *
 * 用一个 `kind` 参数合成一份了 —— 真正会漂移的逻辑不在这里。这一层剩下的只
 * 有「五段骨架 + 一张 reason→code 映射表」,而方案 §2.7 明确要求**每个
 * 个 handler 里消失的地方(Next 的 route.ts 也不允许导出 handler 以外的东西,
 * 抽出去就得新开文件)。
 *
 * 重复的代价由测试兜:tests/bff/assets-taxonomy-route.test.ts 用同一张
 * `describe.each` 同时跑两族,folders 一旦与 labels 分叉就当场红。
 *
 * ## 二、限流留着,与 batch 端点相反
 *
 * batch 默认关限流是因为那四个动作幂等、不建行;而 create **真的会建行**,
 * 一个循环就能给自己灌满 200 个标签。所以这里保留最小间隔,另有每用户 200
 * 个的数量上限(由写面查一次 count 拦下,回 `limit_reached` → 409)。
 *
 * 顺序是 `getSignUser → zod → 限流 → 模型`(方案 §2.7):校验放在限流前面,
 * 一条拼错的 body 才不会白占掉用户的窗口。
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

/**
 * 写面失败 → HTTP。写成 `Record<TaxonWriteFailure, …>` 是为了让模型层新增一个
 * 失败原因时这里当场 tsc 红,而不是落进某个 `default` 分支变成 500。
 *
 * `invalid_name` 走 HTTP 时到不了(上面的 zod 先拦),留着是因为这张表必须对
 * 联合完备 —— 少一个键就编译不过。
 *
 * **`reason` 必须原样进 `error.details`**:重名与超上限都是 409,光看 code
 * 分不出来,而这两件事要给用户的话完全不同(「换个名字」vs「先删几个」)。
 * 早先前端只能拿正则去匹配下面这些英文 message —— 那等于把文案变成了协议,
 * 改一个词就把调用方悄悄弄坏。子码是给机器看的,message 是给人看的。
 */
const WRITE_FAILURE: Record<
  TaxonWriteFailure,
  { code: ErrorCode; message: string }
> = {
  duplicate_name: { code: 'conflict', message: 'label name already exists' },
  limit_reached: { code: 'conflict', message: 'label limit reached' },
  not_found: { code: 'not_found', message: 'label not found' },
  invalid_name: { code: 'validation', message: 'invalid label name' },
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
      await listAssetTaxa(user.id, 'label', { ownerId: owner.ownerId })
    );
  } catch (err) {
    /*
     * 刻意不退化成空数组:空列表与「你还没建过任何标签」长得一模一样,故障
     * 会被伪装成一个合理的空态 —— 而用户接下来会在一个其实塞满标签的库上
     * 重新建一遍,撞出一片 409。
     */
    console.error('[api/assets/labels] list failed', err);
    return errorJson('internal', 'label list failed');
  }
}

export async function POST(request: Request) {
  try {
    const user = await getSignUser();
    if (!user) {
      return errorJson('unauthenticated', 'sign in required');
    }

    // 坏 JSON / 空 body 会抛,接住它:客户端拼错不该长成 500。
    const raw: unknown = await request.json().catch(() => undefined);
    const parsed = TaxonMutation.safeParse(raw);
    if (!parsed.success) {
      return errorJson('validation', 'invalid label name');
    }

    const limited = await enforceMinIntervalRateLimit(request, {
      intervalMs: CREATE_MIN_INTERVAL_MS,
      keyPrefix: 'assets-labels-create',
      extraKey: user.id,
    });
    if (limited) {
      const retryAfterSec = Number(limited.headers.get('retry-after')) || 0;
      return errorJson('rate_limited', 'too many label writes, slow down', {
        retryable: true,
        ...(retryAfterSec > 0 ? { retryAfterMs: retryAfterSec * 1000 } : {}),
      });
    }

    const result = await createAssetTaxon(user.id, 'label', parsed.data.name);
    if (!result.ok) {
      const failure = WRITE_FAILURE[result.reason];
      return errorJson(failure.code, failure.message, {
        details: { reason: result.reason },
      });
    }

    return itemJson(result.taxon);
  } catch (err) {
    console.error('[api/assets/labels] create failed', err);
    return errorJson('internal', 'label create failed');
  }
}
