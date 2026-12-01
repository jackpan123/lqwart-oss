/**
 * `/api/director/stories/[id]/resources` —— 故事级资源库(第三批)。
 *
 * ## GET —— 列这个故事生成过的全部资产
 *
 * 与 `board` 端点的分工:board 回的是「成片结构」(场景 → 镜头 → 版本),
 * 这里回的是「素材池」—— 包括**没挂上任何镜头 / 任何轨**的那些,以及
 * **失败**的那些。右面板三个 tab(Media / Music / Voiceover)读它,因此
 * 才长得出 `Add to timeline` 与失败行三件套。
 *
 * 缺省 = 全要。给了不认识的词一律忽略(不 400:这是个读面,宁可多回)。
 *
 * ## POST —— 两个 action
 *
 * ### `{ action: 'retry', jobId }` —— 失败行的 `Retry`
 *
 * 服务端按 jobId 取回**当初那一单的归一化受理参数**再投一次(见
 * models/director-resources.ts 头注),客户端一个参数都不用传 —— 传参数就等于
 * 让前端自报要买什么,那是资金面。
 *
 * 幂等键现摇 UUID:重试的语义就是「再买一单」,复用旧键会被内核当
 * duplicate 直接回原来那一单(即那单永远重不了)。
 *
 * ### `{ action: 'import', assetIds }` —— 从全局资产库导入(0080)
 *
 * `batchCopyResources`:**拷贝**语义,原件留在库里,story 池落一条新行。
 * 两池隔离(#450/#451/#452)之前用户只能把库里的图下载到本机再传一遍 ——
 * 这条 action 就是补上那条反向通道。
 *
 * 时长。「选完直接挂到某个镜头」是版本面的事(`addVersionFromUrl`),不走这里。
 *
 * ### `{ action: 'remove', resourceIds }` —— 把导入件移出池子(0080 的软删侧)
 *
 * `director_story_resource.deleted_at` 唯一的写入方。只认 `import:` 那一类
 * (前三段各有各的移出入口,理由见模型层)。**幂等**:重放影响 0 行也回 200,
 * 与 import 那边「一条都没落就报 not_found」刻意相反 —— 理由写在各自的分支上。
 */
import {
  DIRECTOR_RESOURCE_KINDS,
  DirectorResourcePostInput,
  type DirectorResourceImportResult,
  type DirectorResourceKind,
  type DirectorResourceRemoveResult,
} from '@/shared/contracts/director';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { getUuid } from '@/shared/lib/hash';
import { submitJob } from '@/shared/lib/platform-client';
import {
  getDirectorRetryTarget,
  importDirectorStoryResources,
  listDirectorStoryResources,
  removeDirectorStoryResources,
} from '@/shared/models/director-resources';
import { getActiveOwner, getSignUser } from '@/shared/models/user';

function parseKinds(raw: string | null): DirectorResourceKind[] | undefined {
  if (!raw) return undefined;
  const known = new Set<string>(DIRECTOR_RESOURCE_KINDS);
  const kinds = raw
    .split(',')
    .map((part) => part.trim())
    .filter((part): part is DirectorResourceKind => known.has(part));
  return kinds.length > 0 ? kinds : undefined;
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');

    const { id } = await params;
    const kinds = parseKinds(
      new URL(request.url).searchParams.get('resourceType')
    );
    const items = await listDirectorStoryResources(user.id, id, { kinds });
    if (!items) return errorJson('validation', 'story not found');

    return itemJson({ items });
  } catch (err) {
    console.error('[api/director/stories/:id/resources] list failed', err);
    return errorJson('internal', 'resource list failed');
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');

    const { id } = await params;
    const body: unknown = await request.json().catch(() => null);
    const parsed = DirectorResourcePostInput.safeParse(body);
    /* 不回显 zod issues:里面会带上客户端传来的 id 原文,而此刻还没做过任何
       属主判定(assets/batch 同款措辞纪律)。 */
    if (!parsed.success) {
      return errorJson('validation', 'invalid resource request');
    }

    // 记账 / 归属主体 = 当前工作区(团队工作区第二期);createdByUserId 仍是本人。
    // 提到分支之前:导入分支拿它判资产可见性,重投分支拿它记账,同一份不取两次。
    const owner = (await getActiveOwner()) ?? {
      ownerType: 'user' as const,
      ownerId: user.id,
    };

    if (parsed.data.action === 'import') {
      const outcome = await importDirectorStoryResources(
        user.id,
        id,
        parsed.data.assetIds,
        parsed.data.audioCategory,
        { ownerId: owner.ownerId }
      );
      /* story 不是你的 / 不存在 / 已软删 —— 与 GET 同一句话、同一个 code。 */
      if (!outcome) return errorJson('validation', 'story not found');
      /*
       * **一条都没落**才报错(照 /api/assets/batch 的 `applied.length === 0`
       * 先例,那边用的也是 not_found)。为什么不是「有 skipped 就整单 400」:
       * 部分成功时界面上确实多了东西,报错会让前端把真发生了的那部分一起
       * 回滚掉(乐观补丁被撤),用户看见的是「什么都没加」而库里加了。
       * 反过来,一条都没落时这次导入对用户完全没有发生,静默 200 只会让他
       * 盯着空面板猜。
       */
      if (outcome.imported.length === 0) {
        return errorJson('not_found', 'those items are not available');
      }
      return itemJson({
        action: 'import',
        ...outcome,
      } satisfies DirectorResourceImportResult);
    }

    if (parsed.data.action === 'remove') {
      const removed = await removeDirectorStoryResources(
        user.id,
        id,
        parsed.data.resourceIds
      );
      if (!removed) return errorJson('validation', 'story not found');
      /*
       * 一条都没删**不报错**,与 import 那边刻意相反:移出是幂等动作,重放
       * (双击、或者别的标签页已经移过了)第二次影响 0 行正是预期,报 404 会
       * 让界面弹一句「那些东西不可用」而用户什么也没做错。前端照回体重拉列表
       * 就能得到正确状态。
       */
      return itemJson({
        action: 'remove',
        removed,
      } satisfies DirectorResourceRemoveResult);
    }

    const target = await getDirectorRetryTarget(user.id, id, parsed.data.jobId);
    /* 不是本故事的单 / 不是失败态 / 不属于该用户 —— 对用户是同一句话。 */
    if (!target) return errorJson('validation', 'that job cannot be retried');

    const upstream = await submitJob({
      ownerType: owner.ownerType,

      ownerId: owner.ownerId,
      createdByUserId: user.id,
      idempotencyKey: getUuid(),
      capability: target.capability,
      canonicalModelId: target.canonicalModelId,
      input: target.input,
      ...(target.tool ? { tool: target.tool } : {}),
    });

    /* 状态码映射照 accept-envelope 的冻结表(与提交面同一张)。 */
    if (upstream.status === 200 || upstream.status === 202) {
      const payload = upstream.body as { jobId?: unknown } | null;
      const jobId = typeof payload?.jobId === 'string' ? payload.jobId : null;
      if (!jobId) return errorJson('internal', 'accepted without a jobId');
      return itemJson({ jobId });
    }
    if (upstream.status === 402) {
      return errorJson('insufficient_credits', 'not enough credits to retry');
    }
    if (upstream.status === 422) {
      return errorJson('model_unavailable', 'that model is unavailable now');
    }
    if (upstream.status === 503) {
      return errorJson('accepts_disabled', 'submissions are paused right now');
    }
    return errorJson('provider_failed', `retry failed (${upstream.status})`);
  } catch (err) {
    /* 两个 action 共用这一条:日志里带 err 才分得清是重投还是导入炸的。 */
    console.error('[api/director/stories/:id/resources] write failed', err);
    return errorJson('internal', 'resource write failed');
  }
}
