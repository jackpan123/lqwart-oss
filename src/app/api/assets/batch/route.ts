/**
 * POST /api/assets/batch —— 八个 UI 动作共用的一条判别式写端点(端点 5)。
 *
 * ☆ 收藏 / 取消、🗑 删除 / 撤销、🏷 打标 / 去标、📁 归档 / 移出,四个 action
 * 各带一个「绝对目标态」。词表与形状的唯一来源是
 * contracts/asset-mutations.ts,本文件一个字段都不自己解析。
 *
 * ## 一、为什么是一条而不是六条(方案 §2.5)
 *
 * `src/middleware.ts:85` 的 matcher 把整个 `/api` 排除在中间件之外,每个
 * handler 必须自己鉴权 —— 于是**每多一个 handler 就多一处能忘写属主校验的
 * 地方**。收敛成一条之后越权检查物理上只有一份;单卡操作就是「数组长度 1」
 * 走同一条码,结构性排除「单个有校验、批量忘了」这一经典洞;18 项批删也从
 * 18 次 Hyperdrive 往返压成 1 次。
 *
 * ## 二、这个 handler 里没有一行鉴权代码,这是刻意的
 *
 * 四个 `setAssets*` 全部经由 `applyAssetBatch()` → `resolveVisibleAssetIds()`,
 * 那是**写面唯一的授权判定点**(dm-M1)。本文件只做三件事:翻译 HTTP、按
 * action 分派、把「零命中」翻成 404。想绕开鉴权就得绕开那个函数,而那在
 * review 里是一眼可见的。
 *
 * ①一个 id 都不可见、②labelId 不是你的、③folderId 不是你的 —— 三者共用
 * 下面那一条 `NOT_FOUND_MESSAGE`。②③的措辞因此对「标签不存在」这件事只字
 * 不提:分开报会告诉调用方「这个 label id 存在但不属于你」,那就是一条存在性
 * 探针。同理 `skipped[].reason` 只有 `not_found` 一个值。
 *
 * ## 四、默认不限流(api-M5)
 *
 * `rate-limit.ts` 的 `buildKey` 含 pathname 但不含 body,四个动作会共用同一个
 * 窗 —— 收藏一张图会把接下来一秒的删除也挡掉。而这四个写全是幂等的、不建
 * 资产行、不花钱;workerd 上没有 Upstash 时它还只是 per-isolate 的假限流。
 * 所以 `ASSETS_BATCH_MIN_INTERVAL_MS` 默认 0(`enforceMinIntervalRateLimit`
 * 对 0 直接 return null),旋钮留着以备真被刷。
 *
 * ## 五、不开事务、不要 Idempotency-Key
 *
 * 写入是单条语句本身原子;鉴权与写入之间的 TOCTOU 窗口最坏是「给一条刚被
 * 用户自己隐藏的资产加了个收藏」,无跨用户影响也无资金参与。四个动作收的
 * 是绝对目标态,重放 N 次 ≡ 1 次,所以不需要 `POST /api/jobs` 那一套。
 */
import {
  AssetBatchRequest,
  type AssetBatchResult,
} from '@/shared/contracts/asset-mutations';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { enforceMinIntervalRateLimit } from '@/shared/lib/rate-limit';
import { setAssetsFolder, setAssetsLabel } from '@/shared/models/asset-taxonomy';
import {
  setAssetsFavorite,
  setAssetsHidden,
  type AssetBatchOutcome,
} from '@/shared/models/asset-user-state';
import { getActiveOwner, getSignUser } from '@/shared/models/user';

/** 三种 404 共用,任何分支都不许改写它(见文件头注三)。 */
const NOT_FOUND_MESSAGE = 'asset not found';

/**
 * action → 模型层函数。返回 `null` = 目标标签/文件夹不是本人的。
 *
 * 写成穷尽 switch 而不是查表:往契约的判别联合里加第五个 action 时,这里会
 * 因为「函数缺少结尾 return」当场 tsc 红 —— 而查表写法只会在运行时静默漏掉
 * 那个新动作(请求合法、200、什么都没做)。
 */
function applyBatch(
  userId: string,
  /** 当前归属主体(团队工作区第二期):只换可见性判据,侧表行仍按 userId 写。 */
  ownerId: string,
  body: AssetBatchRequest
): Promise<AssetBatchOutcome | null> {
  const opts = { ownerId };
  switch (body.action) {
    case 'favorite':
      return setAssetsFavorite(userId, body.assetIds, body.value, opts);
    case 'hide':
      return setAssetsHidden(userId, body.assetIds, body.value, opts);
    case 'label':
      return setAssetsLabel(
        userId,
        body.assetIds,
        body.labelId,
        body.value,
        opts
      );
    case 'folder':
      return setAssetsFolder(userId, body.assetIds, body.folderId, opts);
  }
}

export async function POST(request: Request) {
  try {
    const user = await getSignUser();
    if (!user) {
      return errorJson('unauthenticated', 'sign in required');
    }
    // 当前归属主体(团队工作区第二期):Personal 时 ownerId === user.id,行为不变。
    const owner = (await getActiveOwner()) ?? {
      ownerType: 'user' as const,
      ownerId: user.id,
    };

    /*
     * 坏 JSON / 空 body 会让 `request.json()` 抛异常。不接住它就会冒到外层
     * catch 变成 500 —— 一个纯粹的客户端拼错不该长成服务器故障。
     */
    const raw: unknown = await request.json().catch(() => undefined);
    const parsed = AssetBatchRequest.safeParse(raw);
    if (!parsed.success) {
      // 不回显 zod 的 issues:里面会带上客户端传来的 assetIds 原文,而这条
      // 响应还没经过任何属主判定。措辞对四个 action 一视同仁。
      return errorJson('validation', 'invalid asset batch request');
    }

    const limited = await enforceMinIntervalRateLimit(request, {
      intervalMs: Number(process.env.ASSETS_BATCH_MIN_INTERVAL_MS) || 0,
      keyPrefix: 'assets-batch',
      extraKey: user.id,
    });
    if (limited) {
      const retryAfterSec = Number(limited.headers.get('retry-after')) || 0;
      return errorJson('rate_limited', 'too many asset writes, slow down', {
        retryable: true,
        ...(retryAfterSec > 0 ? { retryAfterMs: retryAfterSec * 1000 } : {}),
      });
    }

    const outcome = await applyBatch(user.id, owner.ownerId, parsed.data);

    /*
     * `null`(目标标签/文件夹不是我的)与「一个资产都不可见」回同一个 404。
     * 判的是 `applied` 而不是写入影响行数:后者在幂等重放时天然为 0(dm-M1),
     * 照它判会让第二次收藏同一条资产回 404,星星当着用户的面跳回去。
     */
    if (!outcome || outcome.applied.length === 0) {
      return errorJson('not_found', NOT_FOUND_MESSAGE);
    }

    // action 从请求里原样带回,前端据此把结果对到自己那批乐观补丁上。
    return itemJson({
      action: parsed.data.action,
      ...outcome,
    } satisfies AssetBatchResult);
  } catch (err) {
    console.error('[api/assets/batch] write failed', err);
    return errorJson('internal', 'asset batch failed');
  }
}
