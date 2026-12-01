import { directorDefaultModel } from '@/shared/contracts/director-model-policy';

import 'server-only';

import { and, desc, eq, isNull } from 'drizzle-orm';

import { db } from '@/core/db';
import { directorStory, job } from '@/config/db/schema';
import type { CreativeEntityKind } from '@/shared/contracts/creative-entities';

import {
  attachDirectorSeriesAnchor,
  createCreativeEntity,
  listDirectorSeriesOriginEntities,
  listStoryEntities,
  updateCreativeEntity,
} from './creative-entity';
import {
  submitDirectorGeneration,
  type DirectorSubmitOutcome,
} from './director-media-tools';
import type { TurnJobWaiter } from './director-turn-jobs';
import { fetchImageModelCatalog } from './model-catalog';

/** agent 视角的锚点类型。映射到 creative_entity.kind 见 `ENTITY_KIND_OF`。 */
export type DirectorAnchorKind = 'character' | 'location' | 'prop';

/**
 * 三类锚点 → `creative_entity.kind`。
 *
 * 与批④右栏三分组同口径(CHARACTERS=character / LOCATIONS=world+background /
 * OBJECTS=object+style)—— 走别的 kind 会让锚点在右栏分错组。
 */
const ENTITY_KIND_OF: Record<DirectorAnchorKind, CreativeEntityKind> = {
  character: 'character',
  location: 'world',
  prop: 'object',
};

export interface DirectorAnchorInput {
  kind: DirectorAnchorKind;
  name: string;
  /** 一句话人设 / 场地说明,进 `creative_entity.description`。 */
  description: string;
  /** 外观提示词。**不要**自己写"character sheet"版式,版式由本模块拼。 */
  appearance: string;
  /**
   * 显式重拍:跳过认领,真金白银再出一张新图。缺省 false —— 同名重呼
   * 恒是免费的「捡回上一张」,想换造型必须明说。
   */
  redo?: boolean;
}

export interface DirectorAnchor {
  entityId: string | null;
  kind: DirectorAnchorKind;
  name: string;
  description: string;
  /** 锚点图 URL(定妆表 / 场地板);没出来是 null。 */
  refUrl: string | null;
  jobId: string | null;
  /**
   * 图还在渲染(作业非终态、钱已冻上)。调用方要把这些 jobId 记进回合的
   * stillRendering,让接力棒歇够 45s 再回来 —— 靠 error 文案判等价于用
   * 字符串当契约。
   */
  pending: boolean;
  /** 英文,直接给模型看。 */
  error: string | null;
  refs?: string[];
  currentRevisionId?: string | null;
  versions?: import('@/shared/contracts/director-shot-spec').CreativeEntityVersion[];
}

/**
 * 锚点图的版式提示词。
 *
 * 这三段是**功能性的**,不是文案:定妆表之所以能锁脸,靠的就是「同一张脸的
 * 多个角度 + 多个表情放在一张图里」——图片模型据此才能在后续每一镜里复现
 * 同一个人。把它简化成「一张角色立绘」就退回到人物漂移。
 */
function anchorPrompt(item: DirectorAnchorInput): string {
  switch (item.kind) {
    case 'character':
      return (
        `Character sheet for ${item.name}. ${item.appearance}. ` +
        'Multiple angles of the SAME face on one sheet: front view, 3/4 view, profile; ' +
        'plus expression studies — neutral, soft smile, laughing, serious. ' +
        'Consistent identity across every panel, clean neutral studio background, ' +
        'even lighting, full body and head-and-shoulders insets.'
      );
    case 'location':
      return (
        `Location plate: ${item.name}. ${item.appearance}. ` +
        'Establishing wide shot of the empty set, no people, ' +
        'consistent time of day and lighting, cinematic composition.'
      );
    case 'prop':
      return (
        `Product plate: ${item.name}. ${item.appearance}. ` +
        'Clean three-quarter hero shot on a neutral surface, plus a straight-on view, ' +
        'consistent branding and proportions, studio lighting, no people.'
      );
  }
}

/** 认领口径:同故事、同类、同名(大小写与首尾空白不参与身份)。 */
function anchorKeyOf(kind: string, name: string): string {
  return `${kind} ${name.trim().toLowerCase()}`;
}

const ANCHOR_DEAD_STATES = new Set([
  'FAILED',
  'CANCELED',
  'EXPIRED',
  'QUARANTINED',
]);

/**
 * 找出**本剧**已经下过单的锚点作业 —— **认领,而不是重新付费**。
 *
 * 为什么幂等键保不住这笔钱:键材料含 `route.input`(整个提示词在内),而
 * appearance 是模型逐回合现写的 —— 换个措辞就是新键新预留。2026-09-01 生产
 * 实锤:两跳接力各交了一批 4 单,8 张图全渲染成功,却一个实体都没落。
 * 所以收敛不能建在「模型能一字不差复述自己」上,身份取 (剧, kind, name):
 * 提交时把它打进 `toolParams.directorAnchor`(与 world-shots 靠
 * `toolParams.worldId` 归属同一先例),重呼时先查后交。
 *
 * 认领作用域是**整部剧**而不止本 story(S1,0107):同一 project 下全部存活
 * story 的 id 集合。EP2 重跑同名锚点时认领回 EP1 已付过钱的那张定妆表,
 * 不重渲染、不双扣 —— 锚点连贯性正是定妆表存在的意义(0078 头注)。查不到
 * 本 story(不该发生)时退回单 story 口径,失效方向偏保守(不扩大认领)。
 *
 * 每个 key 的裁决:最新的 SUCCEEDED 优先(redo 出的新图天然是最新的);
 * 没有成的就取最新的在途单接着等;死单(FAILED 族)不认领 —— 重交是对的。
 */
async function adoptableAnchorJobs(
  userId: string,
  storyId: string
): Promise<Map<string, { jobId: string; state: string }>> {
  const selfRows = (await db()
    .select({ projectId: directorStory.projectId })
    .from(directorStory)
    .where(and(eq(directorStory.id, storyId), eq(directorStory.userId, userId)))
    .limit(1)) as { projectId: string }[];
  const projectId = selfRows[0]?.projectId ?? null;

  const scopeIds = new Set<string>([storyId]);
  if (projectId) {
    const siblings = (await db()
      .select({ id: directorStory.id })
      .from(directorStory)
      .where(
        and(
          eq(directorStory.userId, userId),
          eq(directorStory.projectId, projectId),
          isNull(directorStory.deletedAt)
        )
      )
      .limit(500)) as { id: string }[];
    for (const sibling of siblings) scopeIds.add(sibling.id);
  }

  const rows = (await db()
    .select({ id: job.id, state: job.state, input: job.input })
    .from(job)
    .where(eq(job.ownerId, userId))
    .orderBy(desc(job.createdAt))
    .limit(400)) as { id: string; state: string; input: string }[];

  const best = new Map<string, { jobId: string; state: string }>();
  for (const row of rows) {
    /* 预筛不进 SQL:input 是 TEXT 列,两个 LIKE 也救不了含引号的名字;
       近 400 单在个人账号量级下必然盖住一部片子的锚点窗口。 */
    if (!row.input.includes('"directorAnchor"')) continue;
    let parsed: {
      toolParams?: {
        directorAnchor?: { kind?: unknown; name?: unknown; view?: unknown };
        directorStoryId?: unknown;
      };
    } | null = null;
    try {
      parsed = JSON.parse(row.input);
    } catch {
      continue;
    }
    const marker = parsed?.toolParams?.directorAnchor ?? null;
    if (
      !marker ||
      typeof marker.kind !== 'string' ||
      typeof marker.name !== 'string'
    ) {
      continue;
    }
    /* 带 view 的是给已有锚点补的视图(director-anchor-views.ts),不是主图
       —— 认领成主图会把多视角图换成封面。 */
    if (marker.view !== undefined) continue;
    /* 归属闸:这一单必须是**本剧**某一集下的(身份 = 剧 × kind × name)。 */
    const owner = parsed?.toolParams?.directorStoryId;
    if (typeof owner !== 'string' || !scopeIds.has(owner)) continue;
    if (ANCHOR_DEAD_STATES.has(row.state)) continue;
    const key = anchorKeyOf(marker.kind, marker.name);
    const held = best.get(key);
    /* 行序已是新→旧:成单一锤定音;在途单只在还没有成单时占位。 */
    if (held?.state === 'SUCCEEDED') continue;
    if (row.state === 'SUCCEEDED' || !held) {
      best.set(key, { jobId: row.id, state: row.state });
    }
  }
  return best;
}

/** 定妆表铺多角度,方图最省;场地板与产品板跟片子的画幅走。 */
function anchorAspect(
  kind: DirectorAnchorKind,
  aspectRatio: string | null
): string | undefined {
  if (kind === 'character') return '1:1';
  return aspectRatio ?? undefined;
}

/**
 * 建立一批锚点:生成锚点图 → 落 creative_entity → 绑到 story。
 *
 * locations 全出完再拿去评审)。逐个建会把回合步数吃光。
 *
 * ## 幂等作用域是 **story,不是回合**(与其它生成口的唯一分歧)
 *
 * 其它生成口的幂等种子取回合 messageId:同回合内的重试收敛成 duplicate,
 * 下一回合真想重拍时照常出新单。锚点不能这么做 —— 一张定妆表等单超时
 * (返回 `still rendering`)之后,那张图**没有任何别的路能变成锚点**:
 * 落实体只发生在本函数里,而 `check_generation` 只把产物落到镜头上,锚点
 * 单根本没有 shotId。回合种子下模型唯一的动作是下一回合重新 create_anchors
 * —— 新 messageId = 新幂等键 = **同一张定妆表被第二次全额扣费**,而第一张
 * 已经渲染好的图永远没人认领。
 *
 * **story 种子救不了这笔钱**(2026-09-01 生产实锤):幂等键的材料含
 * `route.input`,而 appearance 是模型逐回合现写的 —— 换个措辞就是新键,
 * 两跳接力交了两批 8 单、图全成、实体零落。跨回合的收敛因此改走**认领**
 * (`adoptableAnchorJobs`:按 toolParams.directorAnchor 归属标先查后交,
 * 认领作用域是**整部剧** —— EP2 重跑同名锚点认回 EP1 已付款的那张),
 * 想换造型走 item.redo 显式重拍;story 种子只兜同回合内的原样重试。
 */
export async function createDirectorAnchors(params: {
  userId: string;
  storyId: string;
  waiter: TurnJobWaiter;
  /** 故事已锁的画幅;未锁传 null。 */
  aspectRatio: string | null;
  items: DirectorAnchorInput[];
  /** 等单预算(毫秒),由回合按剩余时间夹好后传进来。 */
  budgetMs: number;
  /** 不给就取图片目录第一条。 */
  modelSlug?: string;
  /**
   * 受理成功即回调 —— 回合的花费记账口(`recordSpend`)。
   * **duplicate 不回调**:那一单的钱是更早的回合花的,再记一条就是把同
   * 一笔钱在两个回合的 Credits Used 浮层里各报一次。
   */
  onSubmitted?: (outcome: DirectorSubmitOutcome) => void;
  /** 作业终态失败 = 内核已全额释放预留 = 没花钱,把明细撤掉(`dropSpend`)。 */
  onFailed?: (jobId: string) => void;
}): Promise<{ anchors: DirectorAnchor[]; modelName: string | null }> {
  const { userId, storyId, waiter, items } = params;

  // A selected library asset already has an approved look. Reuse its ID and
  // references before any vendor submission; do not regenerate or mutate it.
  let bound: NonNullable<Awaited<ReturnType<typeof listStoryEntities>>>;
  try {
    bound = (await listStoryEntities(userId, storyId)) ?? [];
  } catch (err) {
    console.error('[director-anchors] bound asset lookup failed', err);
    return {
      modelName: null,
      anchors: items.map((item) => ({
        entityId: null,
        kind: item.kind,
        name: item.name,
        description: item.description,
        refUrl: null,
        jobId: null,
        pending: false,
        error:
          'could not check for anchor renders that are already paid for — call create_anchors again',
      })),
    };
  }
  const reused = new Map<number, DirectorAnchor>();
  items.forEach((item, index) => {
    if (item.redo) return;
    const matches = bound.filter(
      (entity) =>
        entity.librarySaved &&
        anchorKindOf(entity.kind) === item.kind &&
        entity.name.trim().toLowerCase() === item.name.trim().toLowerCase() &&
        (entity.thumbUrl || entity.refs[0])
    );
    if (matches.length === 1) {
      const entity = matches[0];
      reused.set(index, {
        entityId: entity.id,
        kind: item.kind,
        name: entity.name,
        description: entity.description ?? item.description,
        refUrl: entity.thumbUrl ?? entity.refs[0],
        jobId: null,
        pending: false,
        error: null,
      });
    } else if (matches.length > 1) {
      reused.set(index, {
        entityId: null,
        kind: item.kind,
        name: item.name,
        description: item.description,
        refUrl: null,
        jobId: null,
        pending: false,
        error:
          'multiple selected assets share this name — rename them before creating anchors',
      });
    }
  });
  if (reused.size) {
    const pending = items.filter((_, index) => !reused.has(index));
    const generated = pending.length
      ? await createDirectorAnchors({ ...params, items: pending })
      : { anchors: [], modelName: null };
    let next = 0;
    return {
      anchors: items.map(
        (_, index) => reused.get(index) ?? generated.anchors[next++]
      ),
      modelName: generated.modelName,
    };
  }

  const catalog = await fetchImageModelCatalog().catch(() => null);
  const pool = catalog?.createModels ?? [];
  const model = params.modelSlug
    ? pool.find((entry) => entry.slug === params.modelSlug)
    : directorDefaultModel(pool, 'image');
  if (!model) {
    return {
      anchors: items.map((item) => ({
        entityId: null,
        kind: item.kind,
        name: item.name,
        description: item.description,
        refUrl: null,
        jobId: null,
        pending: false,
        error: 'no image model is available right now',
      })),
      modelName: null,
    };
  }

  /*
   * 先查认领表:同 (story, kind, name) 的旧单能捡就捡(成单直接收割、在途
   * 单接着等),只有真没有才付费新交。查询失败**封口不放行** —— 放行就是
   * 在「查询抖一下」的日子里重演二次扣费;模型下一跳重呼即可。
   */
  let adoptable: Map<string, { jobId: string; state: string }>;
  try {
    adoptable = await adoptableAnchorJobs(userId, storyId);
  } catch (err) {
    console.error('[director-anchors] adoption lookup failed', err);
    return {
      anchors: items.map((item) => ({
        entityId: null,
        kind: item.kind,
        name: item.name,
        description: item.description,
        refUrl: null,
        jobId: null,
        pending: false,
        error:
          'could not check for anchor renders that are already paid for — call create_anchors again',
      })),
      modelName: model.name ?? model.slug,
    };
  }

  /*
   * 先把全部单发出去再一起等:提交口自带同用户 1s 串行闸,而等单共用回合
   * 那一个轮询器(每 tick 一条 SQL 查全部),所以并发等不额外花子请求预算。
   */
  const submitted = await Promise.all(
    items.map(async (item) => {
      const adopted = item.redo
        ? undefined
        : adoptable.get(anchorKeyOf(item.kind, item.name));
      if (adopted) {
        /* 认领 = 内核语义上的 duplicate:零新预留,钱是先前回合花的,
           不进本回合的 Credits Used 明细。 */
        const outcome: DirectorSubmitOutcome = {
          ok: true,
          jobId: adopted.jobId,
          duplicate: true,
        };
        return { item, outcome };
      }
      const outcome = await submitDirectorGeneration({
        userId,
        storyId,
        tool: 'create-image',
        modelSlug: model.slug,
        /* 同回合内的重试仍收敛;跨回合的收敛靠上面的认领,不靠这把键
           (键材料含提示词,模型换个措辞它就失守 —— 2026-09-01 实锤)。 */
        idempotencySeed: `${storyId}:anchor:${item.kind}:${item.name}`,
        input: {
          prompt: anchorPrompt(item),
          imageCount: 1,
          ...(anchorAspect(item.kind, params.aspectRatio)
            ? { aspectRatio: anchorAspect(item.kind, params.aspectRatio) }
            : {}),
          /* 认领用的归属标(见 adoptableAnchorJobs 头注)。 */
          toolParams: {
            directorAnchor: { kind: item.kind, name: item.name },
          },
        },
      });
      /* 受理即冻结,记账要在这一刻发生;duplicate 的钱是更早的回合花的。 */
      if (outcome.ok && outcome.jobId && !outcome.duplicate) {
        params.onSubmitted?.(outcome);
      }
      return { item, outcome };
    })
  );

  /*
   * 第一阶段:并发等图。等单必须并发(共用一个轮询器,等 N 单与等 1 单同
   * 一个查询预算),而且**只等,不写库**。
   */
  const rendered = await Promise.all(
    submitted.map(async ({ item, outcome }) => {
      if (!outcome.ok || !outcome.jobId) {
        return {
          item,
          jobId: outcome.jobId ?? null,
          asset: null,
          pending: false,
          error: outcome.message ?? outcome.error ?? 'submit failed',
        };
      }
      const snap = await waiter.wait(outcome.jobId, params.budgetMs);
      if (!snap.terminal) {
        return {
          item,
          jobId: outcome.jobId,
          asset: null,
          pending: true,
          /* 这张图还会渲染完的,钱也已经冻上了 —— 明细不撤。
             下一回合原样再调一次 create_anchors 就会认领它,一分不花。 */
          error:
            'still rendering — call create_anchors again with this same item next turn and it will pick the finished sheet up for free',
        };
      }
      const asset = snap.assets.find((a) => a.contentType.startsWith('image/'));
      if (!asset) {
        /* 终态但没图 = 失败终态 = 内核已全额释放预留,账上撤掉这一条。 */
        if (snap.status !== 'SUCCEEDED') params.onFailed?.(outcome.jobId);
        return {
          item,
          jobId: outcome.jobId,
          asset: null,
          pending: false,
          error: snap.error ?? 'the anchor image did not come back',
        };
      }
      return {
        item,
        jobId: outcome.jobId,
        asset,
        pending: false,
        error: null as string | null,
      };
    })
  );

  /*
   * 第二阶段:**串行**落库。
   *
   * 0078 之后**锚点自己已经不受上限闸管**了(带出身章即跳过 count,理由见
   * `createCreativeEntity`),所以这里护的不再是「16 条并发穿透 200 上限」。
   * 串行仍然保留,理由换成两条:
   *   1. 同名认领靠上面那张 `existingByKey`,它是**落库前**一次性建好的快照。
   *      并发落库时同一回合里两条同名 marker 会双双认领失败、各插一条 ——
   *      右栏多出第二个 Coco,正是下面那句不变式要挡的事;
   *   2. `createCreativeEntity` 对**非锚点**实体仍是「先 count 再 insert」的
   *      两步、闸不原子,而这条链路将来若被复用到不带章的实体上,并发就会
   *      重新把上限穿透掉。
   * 图都已经渲染完了,串行不花额外时间。
   */
  /* Reuse only Director-born entities from this story or its numbered series.
   * Global library imports are deliberately excluded: matching their names
   * must never replace a user's own references. Reusing the original entity
   * also keeps its bound voice when episodes were planned before casting.
   */
  // In a series, reuse Director-born entities across episodes as well as their
  // already-paid images. A pre-created episode must not mint a new voice identity.
  const born = await listDirectorSeriesOriginEntities(userId, storyId);
  /* 同名同类的旧锚点:重跑一次 create_anchors 不该在右栏多出第二个 Coco。 */
  const existingByKey = new Map(
    born.map((entity) => [
      `${anchorKindOf(entity.kind)}\0${entity.name.trim().toLowerCase()}`,
      entity,
    ])
  );

  const anchors: DirectorAnchor[] = [];
  for (const { item, jobId, asset, pending, error } of rendered) {
    const base = {
      kind: item.kind,
      name: item.name,
      description: item.description,
    };
    if (!asset) {
      anchors.push({
        ...base,
        entityId: null,
        refUrl: null,
        jobId,
        pending,
        error,
      });
      continue;
    }

    const key = `${item.kind}\0${item.name.trim().toLowerCase()}`;
    const existing = existingByKey.get(key);
    let entityId: string | null = null;
    let entityError: string | null = null;

    try {
      if (existing) {
        /*
         * 已经有同名锚点就**改它**,不再插一条:幂等重跑、以及「把 Coco 的
         * 头发改深一点」这类修正,都不该让右栏出现两个 Coco、让模型手里多
         * 出一个 id。参考图是**前插**而不是覆盖 —— 用户自己从角色库挂进来
         * 的那几张参考图不能被 agent 抹掉;封面换成新定妆表,因为
         * `resolveAnchorRefs` 优先取 thumbUrl,不换等于新图白出。
         */
        /*
         * 重拍主图(新图 ≠ 旧主图)时,由旧主图派生的视图(多视角 / Face ID,
         * view_refs 标记的那几张)已经过期:从 refs 里撤掉、标记清空,等
         * add_anchor_views 按新主图重补 —— 否则画布「多视角」与分镜参考图
         * 会把旧布景当成新布景的另一个机位。旧主图本身:agent 生成的锚点
         * (未进角色库)一并撤掉;用户角色库里的实体保留,那可能是用户自己
         * 挂的图。
         */
        const oldMain = existing.thumbUrl ?? existing.refs[0] ?? null;
        const remade = oldMain !== null && oldMain !== asset.url;
        const stale = new Set<string>(
          remade
            ? [
                ...Object.values(existing.viewRefs ?? {}),
                ...(existing.librarySaved ? [] : [oldMain]),
              ]
            : []
        );
        const refs = [
          asset.url,
          ...existing.refs.filter(
            (url) => url !== asset.url && !stale.has(url)
          ),
        ].slice(0, 8);
        const updated = await updateCreativeEntity(userId, existing.id, {
          refs,
          thumbUrl: asset.url,
          ...(remade ? { viewRefs: null } : {}),
        });
        entityId = updated?.id ?? null;
        if (!entityId)
          entityError = 'the anchor entity vanished while updating it';
      } else {
        const entity = await createCreativeEntity(userId, {
          kind: ENTITY_KIND_OF[item.kind],
          name: item.name,
          description: item.description,
          refs: [asset.url],
          thumbUrl: asset.url,
          /*
           * 出身章(0078)。**唯一的写入方就是这一行** —— 契约
           * `CreativeEntityInput` 里没有这一项,`POST /api/creative-entities`
           * 盖不了章。带章 = 这个实体是这部片子的施工件,不进全局角色库
           * (`notDirectorAnchorWhere()`),story 软删后自动落回。
           * 漏传的后果是安静的:锚点照样能用,只是又开始污染角色库,而
           * typecheck 不会红(这一项是可选的)—— 所以别顺手删。
           */
          originStoryId: storyId,
          ...(item.kind === 'character'
            ? { backgroundStory: item.description }
            : {}),
        });
        /* null 只有一个意思:上限满了。抛出来的才是真故障 —— 两者报同一句
           话会让模型把一次连接抖动当成「你的角色库满了」转述给用户。 */
        if (!entity) {
          entityError =
            'the image is ready but the character library is full (200 max)';
        } else {
          entityId = entity.id;
          existingByKey.set(key, entity);
        }
      }
    } catch (err) {
      console.error('[director-anchors] entity write failed', err);
      entityError =
        'the image is ready but saving it to the character library failed — try this one again';
    }

    if (!entityId) {
      anchors.push({
        ...base,
        entityId: null,
        refUrl: asset.url,
        jobId,
        pending: false,
        error: entityError,
      });
      continue;
    }

    /*
     * 绑定不是装饰,是**锚点能不能用**的判据:`resolveAnchorRefs` 只认绑在
     * 本 story 上的实体,没绑上的 entityId 传回来会被静默丢弃 —— 那正是这
     * 一批要修的「每镜换脸」。所以绑失败必须如实报,而且不给 entityId。
     */
    const bound = await attachDirectorSeriesAnchor(
      userId,
      storyId,
      entityId
    ).catch(() => false);
    anchors.push({
      ...base,
      entityId: bound ? entityId : null,
      refUrl: asset.url,
      jobId,
      pending: false,
      error: bound
        ? null
        : 'the sheet rendered but could not be attached to this film — it will NOT apply as an anchor; try this one again',
    });
  }

  return { anchors, modelName: model.name ?? model.slug };
}

/** creative_entity.kind → agent 视角的锚点类型(读回时的反向映射)。 */
function anchorKindOf(kind: string): DirectorAnchorKind {
  if (kind === 'world' || kind === 'background') return 'location';
  if (kind === 'character') return 'character';
  return 'prop';
}

/**
 * 读回本故事已绑的锚点。
 *
 * 回合是会接力的,而每一棒都是新的模型上下文 —— 不能指望它记得上一棒建了
 * 哪些锚。开工前先读一遍是 system prompt 里写死的动作。
 */
export async function listDirectorAnchors(
  userId: string,
  storyId: string
): Promise<DirectorAnchor[] | null> {
  const entities = await listStoryEntities(userId, storyId);
  if (!entities) return null;
  const { listCreativeEntityVersions } = await import(
    './creative-entity-versions'
  );
  return Promise.all(
    entities.map(async (entity) => ({
      entityId: entity.id,
      kind: anchorKindOf(entity.kind),
      name: entity.name,
      description: entity.description ?? '',
      refUrl: entity.thumbUrl ?? entity.refs[0] ?? null,
      jobId: null,
      pending: false,
      error: null,
      refs: entity.refs,
      ...(await listCreativeEntityVersions(userId, entity.id)),
    }))
  );
}

/**
 * entityId 列表 → 锚点图 URL 列表。
 *
 * 只认**绑在本故事上**的实体:模型可能把别处看到的 id 抄进来,而拿别的片子
 * 的角色当参考图会静默串戏。取不到的静默丢弃,调用方按 `applied` 回执判断。
 */
export async function resolveAnchorRefs(
  userId: string,
  storyId: string,
  entityIds: string[]
): Promise<string[]> {
  if (entityIds.length === 0) return [];
  const entities = await listStoryEntities(userId, storyId);
  if (!entities) return [];
  const byId = new Map(entities.map((entity) => [entity.id, entity]));
  const urls: string[] = [];
  for (const id of entityIds) {
    const entity = byId.get(id);
    const url = entity?.thumbUrl ?? entity?.refs[0] ?? null;
    if (url) urls.push(url);
  }
  return [...new Set(urls)];
}
