/**
 * 故事级资源库 —— `/api/director/stories/[id]/resources` 的数据层。
 *
 * 三个面:读面 `listDirectorStoryResources`(第三批)、写面
 * `importDirectorStoryResources`(0080,从全局资产库导入)、失败行的
 * `getDirectorRetryTarget`,依次排在下面。
 *
 * ## 为什么必须有这一层
 *
 * oa-rightpanel-voiceover.html):同一个故事列了两条配音,`0:25` 那条挂
 * `In Use`,`0:37` 那条**没有** —— 那是「生成了但没用上」的一条。我们此前
 * 只能列时间轴 clip / 镜头版本,于是:
 *   - 「生成了没用上」的条目根本不存在 → 也就没有 `Add to timeline`;
 *   - 失败的单在面板上凭空消失 → 没有 `Generation failed` / `Credits refunded`
 *     / `Retry` 三件套,用户只看见钱少了、东西没出来。
 *
 * 1. **生成件**:打了 `toolParams.directorStoryId` 的 `job`
 *    (Director 提交面唯一的打标位,见 director-media-tools.ts)+ 它的
 *    `media_asset` 产物行。在途/失败的单没有产物行,照样是一条资源
 *    (状态 pending/processing/failed)—— 这正是缺口所在。
 * 2. **上传的画面**:`director_shot_version.source='uploaded'`(没有 job)。
 * 3. **上传的音频**:`director_clip` 里 `kind='resource'` 且
 *    `resource_type='audio'`、URL 又不是任何生成件产物的那些。
 * 4. **从全局资产库导入的**:`director_story_resource`(0080)。前三段的共同
 *    前提是「已经挂上了什么」(镜头版本 / 时间轴 clip),所以「入池但不挂
 *    镜头」这件事此前根本装不下 —— 而 `blocks/director/shot-media.ts` 的
 *    `Unused` 档正是为它存在的。
 *
 * ## 四段之间的认领约定(加第 5 段的人必须照做)
 *
 * `take()` 按 `item.url` 去重(`seenUrls`),外加 `coveredVersionIds` /
 * `coveredClipIds` 两个集合记「已经被前面认领掉的版本 / clip」。**段的先后
 * 就是优先级**:同一份素材若被多段命中,先跑的那段赢,后面的整条跳过。
 * 顺序不能随手调 —— 第 1 段的卡带 job/prompt/model,第 2 段的卡带 usedIn,
 * 都比第 4 段那条光秃秃的池子行信息多。
 *
 * ## 三条纪律
 *
 * - **创作归属收口在 where**:`job.created_by_user_id = userId` + story 归属先查一次
 *   (`getDirectorStory` 已带 user 维度),别人的 storyId 与不存在等价。
 * - **不编数据**:URL 拼不出来(媒体基址未配)就是 null,前端画占位;
 *   时长/宽高读不到就是 null,绝不拿默认值糊。
 * - **退款只在真退了的时候说**:`credit_reservation.state='RELEASED'` 才写
 *   `refundedCredits`。内核对非成功终态走 HELD→RELEASED(settle.ts),
 *   预留从没 CAPTURE,钱一直在账上;`HELD` 还没结算、`CAPTURED` 是真扣了
 *   (成功后不退,§9.4),这两种都不许显示「Credits refunded」。
 */
import 'server-only';

import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import {
  canonicalModel,
  creditReservation,
  directorClip,
  directorStoryResource,
  job,
  mediaAsset,
} from '@/config/db/schema';
import { assetUrl, videoFrameUrl } from '@/shared/blocks/image-suite/asset-url';
import {
  DIRECTOR_RESOURCE_IMPORT_MAX,
  type DirectorBoard,
  type DirectorResourceFailure,
  type DirectorResourceKind,
  type DirectorResourceStatus,
  type DirectorResourceUsage,
  type DirectorStoryResource,
} from '@/shared/contracts/director';
import { getUuid } from '@/shared/lib/hash';

import { getDirectorStory } from './director';
import { getDirectorBoard } from './director-board';
import { getLibraryAsset } from './media-asset';

/* ------------------------------------------------------------------ */
/* 上限(时间窗已废,理由见 loadTaggedJobs 的头注)。                   */
/* ------------------------------------------------------------------ */

/**
 * 单次最多解析多少条 job —— 面板是滚动列表,不是无限历史。
 *
 * 上限仍在,但它现在的含义变了:超出的部分是**待办的真分页**(按
 * created_at 游标续查),不是「回退到资产库去看」。资产库读面已经把
 * 就是用户哪儿都找不到这一条。加分页之前别顺手把这个数调小。
 *
 * 关于 `RECONCILE_WINDOW_MS`(director-board.ts,7 天):**不跟着改**,
 * 它不是同一件事。那条窗口服务的是「补账」不是「展示」—— 落版本按 job_id
 * 幂等,窗口只用来控每次进编辑器时的扫描量;窗外的老单不再被自动补落成
 * shot_version,但它作为资源仍然列在本面板(可播放 / 下载 / 落轨),用户
 * 找得到东西,不构成黑洞。此处原本写着「与 reconcileDirectorGenerations
 * 同口径」,那句话已经不成立,别再按它把两条窗口绑回去。
 */
const RESOURCE_JOB_MAX = 300;
/**
 * 「成功了但产物行还没落」的宽限窗。超过它还是零产物 = 产物没了
 * (审核下架 / 清理),整条不列;窗内则按「还在跑」显示。
 */
const SETTLE_GRACE_MS = 5 * 60 * 1000;

/**
 * 单次最多列多少条**导入件**(第 4 段,0080)。与 `RESOURCE_JOB_MAX` 同一个
 * 性质:滚动列表的截断点,不是「多的去别处看」—— 导入件在资产库那边照样看得
 * 见(原件从没离开过库),所以它比 job 那条温和,但撞上限一样要留痕。
 */
const RESOURCE_IMPORT_MAX = 300;

/**
 * 内核 job.state → 面板状态。
 *
 * `QUARANTINED` 映到 `paused`:它在内核状态机里不是终态,但要等人工介入,
 */
const JOB_STATE_STATUS: Record<string, DirectorResourceStatus> = {
  ACCEPTED: 'pending',
  QUEUED: 'pending',
  DISPATCHING: 'processing',
  RUNNING: 'processing',
  RECONCILING: 'processing',
  SUSPENDED: 'processing',
  QUARANTINED: 'paused',
  SUCCEEDED: 'completed',
  FAILED: 'failed',
  CANCELED: 'failed',
  EXPIRED: 'failed',
};

/* ------------------------------------------------------------------ */
/* job.input 解析(纯函数,面对任意用户可控 JSON)。                    */
/* ------------------------------------------------------------------ */

export interface DirectorJobTag {
  canvasNodeId?: string;
  canvasInputRevision?: number;
  storyId: string;
  /** 画面单:落到哪个镜头。音频单没有。 */
  shotId: string | null;
  /** 音频单:落到哪条轨(bgm / vo)。画面单没有。 */
  track: 'bgm' | 'vo' | null;
  /** 提交时的 tool slug。 */
  tool: string | null;
  prompt: string | null;
}

function readString(value: unknown, max: number): string | null {
  return typeof value === 'string' && value.length > 0 && value.length <= max
    ? value
    : null;
}

/**
 * `job.input`(JSON 文本)→ Director 打标。
 *
 * 与 `lib/director-shot-input.ts` 的区别:那一支只认「画面单」(要求
 * shotId 必在),这里画面/音频两种都要认 —— 音频单打的是 `directorTrack`。
 * 每个取值点按敌意输入写:缺键 / 非串 / 超长 / JSON 解不出一律 null 不抛。
 */
export function directorTagOfJobInput(jobInput: string): DirectorJobTag | null {
  try {
    const input = JSON.parse(jobInput) as unknown;
    if (!input || typeof input !== 'object') return null;
    const record = input as Record<string, unknown>;
    const params = record.toolParams;
    if (!params || typeof params !== 'object') return null;
    const tagged = params as Record<string, unknown>;
    const storyId = readString(tagged.directorStoryId, 100);
    if (!storyId) return null;
    const rawTrack = readString(tagged.directorTrack, 16);
    const promptRaw =
      readString(record.prompt, 20_000) ??
      readString(record.text, 20_000) ??
      readString(record.input_text, 20_000);
    return {
      ...(readString(tagged.directorCanvasNodeId, 120) &&
      Number.isSafeInteger(tagged.directorCanvasInputRevision) &&
      Number(tagged.directorCanvasInputRevision) > 0
        ? {
            canvasNodeId: String(tagged.directorCanvasNodeId),
            canvasInputRevision: Number(tagged.directorCanvasInputRevision),
          }
        : {}),
      storyId,
      shotId: readString(tagged.directorShotId, 100),
      track: rawTrack === 'bgm' || rawTrack === 'vo' ? rawTrack : null,
      tool: readString(record.tool, 80),
      prompt: promptRaw ? promptRaw.replace(/\s+/g, ' ').trim() || null : null,
    };
  } catch {
    return null;
  }
}

/**
 * tool slug → 音频归类。第 1 段(按打标)与第 4 段(导入件只有库里那条
 * tool_slug)共用同一套猜法 —— 两处各写一份的话,同一段音频在 Music 与
 * Voiceover 两个 tab 之间的归属会随来源不同而漂。
 */
function audioCategoryOfTool(
  tool: string | null
): 'music' | 'voiceover' | null {
  if (!tool) return null;
  if (tool.includes('music')) return 'music';
  if (tool.includes('voice') || tool.includes('speech')) return 'voiceover';
  return null;
}

/**
 * 快照里存的 `audioCategory` → 枚举。**面对任意 JSON,脏值一律当没有**
 * (`resource_metadata` 是 jsonb,写入方将来可能不止一个)。
 */
function audioCategoryOfMeta(
  value: string | null
): 'music' | 'voiceover' | null {
  return value === 'music' || value === 'voiceover' ? value : null;
}

/** 音频归类:轨优先(打标最可靠),没有轨就按 tool 猜,再没有就 null。 */
function audioCategoryOf(tag: DirectorJobTag): 'music' | 'voiceover' | null {
  if (tag.track === 'bgm') return 'music';
  if (tag.track === 'vo') return 'voiceover';
  return audioCategoryOfTool(tag.tool);
}

function kindOfContentType(contentType: string): DirectorResourceKind {
  if (contentType.startsWith('video/')) return 'video';
  if (contentType.startsWith('audio/')) return 'audio';
  return 'image';
}

/** 在途/失败的单还没有产物,只能按 media_type + 打标推它**将会**是什么。 */
function kindOfPendingJob(
  mediaType: string,
  tag: DirectorJobTag
): DirectorResourceKind {
  if (tag.track) return 'audio';
  if (mediaType === 'audio' || mediaType === 'video' || mediaType === 'image') {
    return mediaType;
  }
  return 'video';
}

/* ------------------------------------------------------------------ */
/* 导入件的元数据快照(0080)。                                         */

/* 写面把库里那条资产的 width/height/duration/prompt/tool/model 一起冻进  */
/* `director_story_resource.resource_metadata`,读面第 4 段原样取回。      */

/* 为什么塞 jsonb 而不是各开一列:前三样是 `DirectorResourceMetadata` 本来  */
/* 就有的键(与 director_shot_version.resource_metadata 同形,时长同样以   */
/* 的元数据一并带走)。为展示位开六列、再为下一个展示位开第七列,是把      */
/* 迁移当作 UI 字段表用。                                              */

/* 读的时候按敌意 JSON 写(这一列的历史行可能来自任何版本的写面):缺键 /   */
/* 类型不对 / 不是对象一律 null,绝不抛。                                */
/* ------------------------------------------------------------------ */

function metaOf(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

function metaNumber(meta: Record<string, unknown> | null, key: string) {
  const raw = meta?.[key];
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
}

function metaString(meta: Record<string, unknown> | null, key: string) {
  const raw = meta?.[key];
  return typeof raw === 'string' && raw.length > 0 ? raw : null;
}

/** 库里资产的 kind → 资源形态。`3d` 在 Director 面板里没有位置,当图处理。 */
function kindOfAssetKind(kind: string): DirectorResourceKind {
  return kind === 'video' || kind === 'audio' ? kind : 'image';
}

/* ------------------------------------------------------------------ */
/* 查询                                                                */
/* ------------------------------------------------------------------ */

interface JobRow {
  jobId: string;
  state: string;
  input: string;
  mediaType: string;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: Date;
  canonicalModelId: string;
  displayName: string | null;
}

interface AssetRow {
  id: string;
  jobId: string | null;
  r2Key: string;
  contentType: string;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  createdAt: Date;
}

/** 第 4 段:`director_story_resource` 的一行(0080)。 */
interface ImportRow {
  id: string;
  resourceType: string;
  resourceUrl: string;
  resourceThumbnailUrl: string | null;
  resourceMetadata: unknown;
  source: string;
  createdAt: Date;
}

/**
 * 拉这个故事打标过的 job。
 *
 * 谓词用**表达式等值**而不是 reconcile 那条 `LIKE '%…%'`:0076 给
 * `job.input` 建了同一个表达式的部分索引(`substring(input from
 * '"directorStoryId":"([^"]{1,100})"')`),等值谓词才能吃到它;LIKE 的
 * 前置通配一定走全扫。语义上它也更严(精确取出打标值,不会被别处出现的
 * 同名子串放进来),JS 侧仍然复核一遍。
 *
 * ## 这里**没有**时间下界,不许再加回来
 *
 * 原先有一条 `created_at > now() - 30d`,理由写的是「再早的属于资产库,
 * 不属于这个故事的素材」—— 那是把资产库当兜底退路。两池隔离上线后
 * (资产库读面按 `toolParams.directorStoryId` 整批排除 Director 生成件,
 * 面板和资产库两边都看不到**的黑洞,而生产上 09-02 之前建的 story 已经
 * 在窗外躺着。所以窗口不是「保守一点」,是直接吞数据。
 *
 * 时间窗也从来不是这条查询的性能来源。谓词是对 storyId 的**等值**匹配,
 * 0076 专为它建了部分表达式索引 `idx_job_director_story`(表达式与下面这行
 * LIMIT N`)—— 「按 storyId 取最近 N 条」本来就是索引路径,时间下界不参与。
 * 0076 自己也如实记了:job 表现在才一千多行,规划器暂时仍走
 * `idx_job_owner_created` 再过滤,那条索引是给表长起来之后用的。
 *
 * 而在那条「先按 owner 倒序扫、够 N 条就停」的计划下,时间下界能省的恰恰
 * 只有「一条都不返回」的那种情况:老 story 的 job 全在窗外,扫到 30 天边界
 * 就停 —— 便宜,但结果是空的,正是上面那个黑洞。真正给扫描量收口的是
 * `RESOURCE_JOB_MAX`(和单用户的 job 总量),不是时间。
 */
async function loadTaggedJobs(
  userId: string,
  storyId: string
): Promise<JobRow[]> {
  const rows = (await db()
    .select({
      jobId: job.id,
      state: job.state,
      input: job.input,
      mediaType: job.mediaType,
      errorCode: job.errorCode,
      errorMessage: job.errorMessage,
      createdAt: job.createdAt,
      canonicalModelId: job.canonicalModelId,
      displayName: canonicalModel.displayName,
    })
    .from(job)
    .leftJoin(canonicalModel, eq(job.canonicalModelId, canonicalModel.id))
    .where(
      and(
        eq(job.createdByUserId, userId),
        sql`substring(${job.input} from '"directorStoryId":"([^"]{1,100})"') = ${storyId}`
      )
    )
    .orderBy(desc(job.createdAt))
    .limit(RESOURCE_JOB_MAX)) as JobRow[];

  /*
   * 撞上限必须留痕。时间窗撤掉之后 `RESOURCE_JOB_MAX` 是这条查询唯一的截断点,
   * 而截断在两池隔离下就是「更早的素材哪儿都找不到」—— 与原来那个 30 天窗口
   * 同一个病,只是换了坐标轴。真分页(created_at 游标)落地之前,至少让它在
   * 日志里可见,别再无声地吞。
   */
  if (rows.length === RESOURCE_JOB_MAX) {
    console.warn('[director-resources] job cap hit', {
      storyId,
      cap: RESOURCE_JOB_MAX,
    });
  }
  return rows;
}

/**
 * 每个镜头的显示名 + 它的版本。口径与前端 `shot-media.ts` 的
 * **已排好序的板**来 —— sort_order 是逐场景的分数索引,把全故事的镜头按
 * sort_order 平铺再猜场景序号会算错编号(先例:同一批里跨场景的键会交错)。
 */
function labelShots(board: DirectorBoard): Map<string, string> {
  const labels = new Map<string, string>();
  board.scenes.forEach((scene, si) => {
    scene.shots.forEach((shot, hi) => {
      labels.set(shot.id, shot.title?.trim() || `Shot ${si + 1}.${hi + 1}`);
    });
  });
  return labels;
}

export interface DirectorStoryResourceQuery {
  /** 缺省全要;`['image','video']` = Media tab,`['audio']` = Music/Voiceover。 */
  kinds?: DirectorResourceKind[];
}

/**
 * 聚合一个故事的资源库。story 不属于该用户(或不存在)时返回 null。
 */
export async function listDirectorStoryResources(
  userId: string,
  storyId: string,
  query: DirectorStoryResourceQuery = {}
): Promise<DirectorStoryResource[] | null> {
  const [board, jobs, clipRows, importRows] = await Promise.all([
    /* 板同时给三件事:属主/存在性闸、镜头编号、以及「哪份素材挂在哪儿」。 */
    getDirectorBoard(userId, storyId),
    loadTaggedJobs(userId, storyId),
    db()
      .select({
        id: directorClip.id,
        trackId: directorClip.trackId,
        kind: directorClip.kind,
        resourceUrl: directorClip.resourceUrl,
        resourceType: directorClip.resourceType,
        durationMs: directorClip.durationMs,
        createdAt: directorClip.createdAt,
      })
      .from(directorClip)
      .where(
        and(
          eq(directorClip.storyId, storyId),
          eq(directorClip.userId, userId),
          isNull(directorClip.deletedAt)
        )
      ) as Promise<
      {
        id: string;
        trackId: string;
        kind: string;
        resourceUrl: string | null;
        resourceType: string | null;
        durationMs: number | null;
        createdAt: Date;
      }[]
    >,
    /*
     * 第 4 段的行(0080)。属主闸在 where 里显式带 user_id —— 与本文件其余三段
     * 同口径,不靠复合外键兜(外键只看行在不在)。软删的行不列。
     */
    db()
      .select({
        id: directorStoryResource.id,
        resourceType: directorStoryResource.resourceType,
        resourceUrl: directorStoryResource.resourceUrl,
        resourceThumbnailUrl: directorStoryResource.resourceThumbnailUrl,
        resourceMetadata: directorStoryResource.resourceMetadata,
        source: directorStoryResource.source,
        createdAt: directorStoryResource.createdAt,
      })
      .from(directorStoryResource)
      .where(
        and(
          eq(directorStoryResource.storyId, storyId),
          eq(directorStoryResource.userId, userId),
          isNull(directorStoryResource.deletedAt)
        )
      )
      .orderBy(desc(directorStoryResource.createdAt))
      .limit(RESOURCE_IMPORT_MAX) as Promise<ImportRow[]>,
  ]);
  if (!board) return null;

  /* 撞上限留痕(理由同 loadTaggedJobs 里那段)。 */
  if (importRows.length === RESOURCE_IMPORT_MAX) {
    console.warn('[director-resources] import cap hit', {
      storyId,
      cap: RESOURCE_IMPORT_MAX,
    });
  }

  const wanted = query.kinds?.length ? new Set(query.kinds) : null;
  const versionRows = board.scenes.flatMap((scene) =>
    scene.shots.flatMap((shot) => shot.versions.map((v) => ({ shot, v })))
  );

  /* 只留真打给本 story 的(表达式谓词已经精确,这里是第二道复核)。 */
  const tagged = jobs
    .map((row) => ({ row, tag: directorTagOfJobInput(row.input) }))
    .filter(
      (entry): entry is { row: JobRow; tag: DirectorJobTag } =>
        entry.tag !== null && entry.tag.storyId === storyId
    );

  const jobIds = tagged.map((entry) => entry.row.jobId);

  /* 产物行 + 退款状态,各一条 IN 查询(为空时不发查询)。 */
  const [assetRows, reservationRows] = await Promise.all([
    jobIds.length > 0
      ? (db()
          .select({
            id: mediaAsset.id,
            jobId: mediaAsset.jobId,
            r2Key: mediaAsset.r2Key,
            contentType: mediaAsset.contentType,
            width: mediaAsset.width,
            height: mediaAsset.height,
            durationMs: mediaAsset.durationMs,
            createdAt: mediaAsset.createdAt,
          })
          .from(mediaAsset)
          .where(
            and(
              inArray(mediaAsset.jobId, jobIds),
              eq(mediaAsset.state, 'STORED')
            )
          )
          .orderBy(asc(mediaAsset.createdAt)) as Promise<AssetRow[]>)
      : Promise.resolve([] as AssetRow[]),
    jobIds.length > 0
      ? (db()
          .select({
            jobId: creditReservation.jobId,
            credits: creditReservation.credits,
            state: creditReservation.state,
          })
          .from(creditReservation)
          .where(inArray(creditReservation.jobId, jobIds)) as Promise<
          { jobId: string; credits: number; state: string }[]
        >)
      : Promise.resolve(
          [] as { jobId: string; credits: number; state: string }[]
        ),
  ]);

  const assetsByJob = new Map<string, AssetRow[]>();
  for (const asset of assetRows) {
    if (!asset.jobId) continue;
    const list = assetsByJob.get(asset.jobId);
    if (list) list.push(asset);
    else assetsByJob.set(asset.jobId, [asset]);
  }

  /**
   * 一单可能有多条预留(分步作业每步各自预留,见 schema 注释)。
   * 「退了多少」= 所有 RELEASED 的和;只要有一条还 HELD/CAPTURED,就说明
   * 这单的钱没有全退,那条「Credits refunded」不能显示。
   */
  const refundByJob = new Map<string, number | null>();
  for (const row of reservationRows) {
    const prev = refundByJob.get(row.jobId);
    if (prev === null) continue; // 已判定「没全退」。
    if (row.state === 'RELEASED') {
      refundByJob.set(row.jobId, (prev ?? 0) + row.credits);
    } else {
      refundByJob.set(row.jobId, null);
    }
  }

  const shotLabels = labelShots(board);

  /* URL → 用到它的地方。版本按 resourceUrl 对,clip 也按 resourceUrl 对。 */
  const usageByUrl = new Map<string, DirectorResourceUsage[]>();
  const pushUsage = (url: string, usage: DirectorResourceUsage) => {
    const list = usageByUrl.get(url);
    if (list) list.push(usage);
    else usageByUrl.set(url, [usage]);
  };
  for (const { shot, v } of versionRows) {
    pushUsage(v.resourceUrl, {
      type: 'shot',
      shotId: shot.id,
      versionId: v.id,
      isActive: shot.activeVersionId === v.id,
      label: shotLabels.get(shot.id) ?? 'Shot',
    });
  }
  for (const clip of clipRows) {
    if (clip.kind !== 'resource' || !clip.resourceUrl) continue;
    pushUsage(clip.resourceUrl, {
      type: 'clip',
      clipId: clip.id,
      trackId: clip.trackId,
    });
  }

  const items: DirectorStoryResource[] = [];
  const seenUrls = new Set<string>();
  /** 已经由生成件覆盖到的版本 / clip id —— 上传件补漏时跳过它们。 */
  const coveredVersionIds = new Set<string>();
  const coveredClipIds = new Set<string>();

  const take = (item: DirectorStoryResource) => {
    if (wanted && !wanted.has(item.kind)) return;
    if (item.status === 'paused') return;
    if (item.url) {
      if (seenUrls.has(item.url)) return;
      seenUrls.add(item.url);
    }
    for (const usage of item.usedIn) {
      if (usage.type === 'shot') coveredVersionIds.add(usage.versionId);
      else coveredClipIds.add(usage.clipId);
    }
    items.push(item);
  };

  /* ---- 1. 生成件 ---- */
  for (const { row, tag } of tagged) {
    const status = JOB_STATE_STATUS[row.state] ?? 'processing';
    const assets = assetsByJob.get(row.jobId) ?? [];
    const modelName = row.displayName ?? row.canonicalModelId;
    const audioCategory = audioCategoryOf(tag);

    if (status === 'completed' && assets.length > 0) {
      /* 一单多产物(num_images>1)= 多条资源,各自一条稳定 id。 */
      for (const asset of assets) {
        const url = assetUrl(asset.r2Key);
        if (!url) continue; // 媒体基址未配 —— 拼不出 URL 就不摆假条目。
        const kind = kindOfContentType(asset.contentType);
        take({
          ...(tag.canvasNodeId
            ? {
                canvasNodeId: tag.canvasNodeId,
                canvasInputRevision: tag.canvasInputRevision,
              }
            : {}),
          id: `asset:${asset.id}`,
          kind,
          status: 'completed',
          source: 'generated',
          url,
          thumbnailUrl:
            kind === 'image'
              ? url
              : kind === 'video'
                ? videoFrameUrl(url, 256)
                : null,
          durationMs: asset.durationMs,
          width: asset.width,
          height: asset.height,
          prompt: tag.prompt,
          title: null,
          tool: tag.tool,
          modelName,
          audioCategory: kind === 'audio' ? audioCategory : null,
          createdAt: asset.createdAt.getTime(),
          jobId: row.jobId,
          failure: null,
          usedIn: usageByUrl.get(url) ?? [],
        });
      }
      continue;
    }

    /*
     * SUCCEEDED 却没有产物行,有两种可能,处理必须分开:
     * - 刚刚成功、持久化还没落行 → 当「还在跑」显示,下一次拉取自然翻成完成;
     * - 早就成功、产物行却不在(被审核下架 / 删了)→ **整条不列**。
     *   否则面板上会留一个永远转圈的格子,那比不显示更糟。
     */
    if (
      status === 'completed' &&
      Date.now() - row.createdAt.getTime() > SETTLE_GRACE_MS
    ) {
      continue;
    }
    const kind = kindOfPendingJob(row.mediaType, tag);
    const failure: DirectorResourceFailure | null =
      status === 'failed'
        ? {
            code: row.errorCode,
            message: row.errorMessage,
            refundedCredits: refundByJob.get(row.jobId) ?? null,
            /*
             * 目前恒 true:失败的打标单一定有 capability + canonicalModelId
             * (两列 NOT NULL)且 input 一定解得开(能走到这里就说明解开过)。
             * 仍然把它做成字段而不是让前端写死 —— 「这一单能不能重投」是服务端
             * 的判断,POST 时 `getDirectorRetryTarget` 会再复核一遍;将来加
             * 「内容策略拒绝不给重投」这类规则时,只改这里。
             */
            retryable: !tag.canvasNodeId,
          }
        : null;
    take({
      ...(tag.canvasNodeId
        ? {
            canvasNodeId: tag.canvasNodeId,
            canvasInputRevision: tag.canvasInputRevision,
          }
        : {}),
      id: `job:${row.jobId}`,
      kind,
      status: status === 'completed' ? 'processing' : status,
      source: 'generated',
      url: null,
      thumbnailUrl: null,
      durationMs: null,
      width: null,
      height: null,
      prompt: tag.prompt,
      title: null,
      tool: tag.tool,
      modelName,
      audioCategory: kind === 'audio' ? audioCategory : null,
      createdAt: row.createdAt.getTime(),
      jobId: row.jobId,
      failure,
      usedIn: [],
    });
  }

  /*
   * ---- 2. 上传的画面 ----
   * 也兜住「生成于 30 天窗口之外、但版本还在板上」的那些:资源库不能因为
   * 作业过期就把成片素材弄丢。
   */
  for (const { v } of versionRows) {
    if (coveredVersionIds.has(v.id)) continue;
    const meta = v.resourceMetadata;
    const kind: DirectorResourceKind = v.type === 'image' ? 'image' : 'video';
    take({
      id: `version:${v.id}`,
      kind,
      status: 'completed',
      source: v.source,
      url: v.resourceUrl,
      thumbnailUrl:
        v.resourceThumbnailUrl ??
        (kind === 'image' ? v.resourceUrl : videoFrameUrl(v.resourceUrl, 256)),
      durationMs:
        typeof meta?.duration === 'number'
          ? Math.round(meta.duration * 1000)
          : null,
      width: meta?.width ?? null,
      height: meta?.height ?? null,
      prompt: null,
      title: null,
      tool: null,
      modelName: null,
      audioCategory: null,
      createdAt: v.createdAt,
      /* 板上的版本行不带 job_id(getDirectorBoard 不选它);真属于某一单的
         那些已经在第 1 段按 URL 认领走了,这里剩下的就是上传件。 */
      jobId: null,
      failure: null,
      usedIn: usageByUrl.get(v.resourceUrl) ?? [],
    });
  }

  /* ---- 3. 上传的音频(时间轴上有、又不是任何生成件的) ---- */
  for (const clip of clipRows) {
    if (coveredClipIds.has(clip.id)) continue;
    if (clip.kind !== 'resource' || !clip.resourceUrl) continue;
    if (clip.resourceType !== 'audio') continue;
    const track = clip.trackId.endsWith(':vo')
      ? 'voiceover'
      : clip.trackId.endsWith(':bgm')
        ? 'music'
        : null;
    take({
      id: `clip:${clip.id}`,
      kind: 'audio',
      status: 'completed',
      source: 'uploaded',
      url: clip.resourceUrl,
      thumbnailUrl: null,
      durationMs: clip.durationMs,
      width: null,
      height: null,
      prompt: null,
      title: null,
      tool: null,
      modelName: null,
      audioCategory: track,
      createdAt: clip.createdAt.getTime(),
      jobId: null,
      failure: null,
      usedIn: usageByUrl.get(clip.resourceUrl) ?? [],
    });
  }

  /*
   * ---- 4. 从全局资产库导入的(0080)----
   *
   * **必须排在最后**:前三段命中同一份素材时它们的卡信息更多(第 1 段带
   * job/prompt/model,第 2 段带 usedIn),`take()` 按 URL 去重会让先跑的赢。
   * 具体到这一段:用户先导入一张图入池、之后又把它挂到某个镜头上,第 2 段就
   * 已经出过那张卡(还带着 In Use),这里再出一张就是同一份素材两张卡。
   * 所以这里**不**另设 covered 集合 —— `seenUrls` 就是这一段的认领判据,
   * 因为导入件与前三段之间的同一性只可能表现为同一条 URL。
   *
   * `usedIn` 为空 = 落进 `shot-media.ts` 的 `Unused` 档,那一档从此有货 ——
   * 这正是这张表存在的理由,别顺手给导入件补一个假的 usedIn。
   */
  for (const row of importRows) {
    const kind = kindOfAssetKind(row.resourceType);
    const meta = metaOf(row.resourceMetadata);
    const duration = metaNumber(meta, 'duration');
    take({
      id: `import:${row.id}`,
      kind,
      status: 'completed',
      /* 列上目前只写 'uploaded';值域仍在这里收口,脏值一律当上传件。 */
      source: row.source === 'generated' ? 'generated' : 'uploaded',
      url: row.resourceUrl,
      thumbnailUrl:
        row.resourceThumbnailUrl ??
        (kind === 'image'
          ? row.resourceUrl
          : kind === 'video'
            ? videoFrameUrl(row.resourceUrl, 256)
            : null),
      durationMs: duration === null ? null : Math.round(duration * 1000),
      width: metaNumber(meta, 'width'),
      height: metaNumber(meta, 'height'),
      prompt: metaString(meta, 'prompt'),
      title: metaString(meta, 'title'),
      tool: metaString(meta, 'tool'),
      modelName: metaString(meta, 'modelName'),
      /*
       * **先读快照里用户当时选的 tab,读不到才退回猜 tool。**
       * 顺序不能倒:猜是兜底不是判据 —— `create-music` 的素材从 Voiceover tab
       * 导进来,用户要的就是 Voiceover,猜出来的 music 会把它送去另一个 tab。
       * 退路留着是因为 2026-09-08 之前落的导入行没有这一项(以及非音频浮层
       * 将来若也调 import 时不传)。
       */
      audioCategory:
        kind === 'audio'
          ? (audioCategoryOfMeta(metaString(meta, 'audioCategory')) ??
            audioCategoryOfTool(metaString(meta, 'tool')))
          : null,
      /* 池子里那一行的建行时间,不是原件在库里的生成时间:面板是按「什么时候
         进的这个故事」排的,拿原件时间排会让刚导入的老素材沉到列表底部。 */
      createdAt: row.createdAt.getTime(),
      /* 原件可能确实由某一单生成,但那一单不属于本 story(两池隔离),
         在这里回它的 jobId 等于给失败三件套/Retry 递一个跨故事的把手。 */
      jobId: null,
      failure: null,
      usedIn: usageByUrl.get(row.resourceUrl) ?? [],
    });
  }

  return items.sort((a, b) => b.createdAt - a.createdAt);
}

/* ------------------------------------------------------------------ */
/* 从全局资产库导入(0080)—— 写面                                      */
/* ------------------------------------------------------------------ */

/**
 * 导入结果。两个数组都是 **asset id**、保持请求顺序、已去重。
 *
 * `imported` 里**包含本来就在池子里的那些**:幂等重放对用户是同一件事
 * (「现在这个故事里有它」)。照 INSERT 的影响行数判「新落了几条」会让第二次
 * 导入回「一条都没加」,而池子里明明有(dm-M1 同一条道理)。
 */
export interface DirectorResourceImportOutcome {
  imported: string[];
  skipped: string[];
}

/**
 * 把全局资产库里的若干条原件**拷贝**进故事素材池。
 *
 * 一条新行、`source:'uploaded'`;**字节一份不复制**(理由见 0080 头注)。
 *
 * ## 三道闸,一道都不能省
 *
 * 1. **story**:`getDirectorStory` 带属主 + 未软删(照 `attachStoryEntity`)。
 *    只靠复合外键是不够的 —— 外键只看行在不在,软删的 story 照样过,而在
 *    别的读面里它等于不存在。返回 null(= 不是你的 / 不存在 / 已删)。
 * 2. **每条资产**:`getLibraryAsset(userId, id)` 走 `visibleAssetWhere()`,
 *    是本仓唯一的可见性判据。它**不带** `notDirectorStoryAssetWhere()` ——
 *    那条是列表的展示筛选不是授权判据(media-asset.ts 头注),按 id 取正好
 *    取得到,这也正是本功能能成立的前提。
 * 3. **落库**:`ON CONFLICT (story_id, asset_id) WHERE deleted_at IS NULL
 *    DO NOTHING`。不先查后插 —— READ COMMITTED 下事务内 SELECT 复查挡不住
 *    并发双落(0056 同款哲学);索引带 `WHERE deleted_at IS NULL`,所以
 *    「移出池子再加回来」是一条全新的 INSERT,不会被那条死行永久拒收。
 *
 * ## 为什么一次只敢收 `DIRECTOR_RESOURCE_IMPORT_MAX` 条
 *
 * 每个 id 要走一次 `getLibraryAsset()`,而它自带两条水合查询(标签/文件夹),
 * 24 条 = 一次点击 72 条查询。这是用户点一次 `Add N items` 的代价,付得起;
 * 再放开就该先写一个批量读面(带 `visibleAssetWhere` 的那种),别只改数字。
 */
export async function importDirectorStoryResources(
  userId: string,
  storyId: string,
  assetIds: string[],
  /**
   * 音频导入时用户当时站的那个 tab(契约 `DirectorResourceImportInput`)。
   * 给了就直接落进快照,读面不必再猜 tool slug —— 猜错的两种结局(归错 tab /
   * 两个 tab 都不显示)理由写在契约那一处。非音频调用方不传。
   */
  audioCategory?: 'music' | 'voiceover',
  /** 当前归属主体(团队工作区第二期):只换资产可见性判据;story 与池行仍按人。 */
  opts?: { ownerId?: string }
): Promise<DirectorResourceImportOutcome | null> {
  const story = await getDirectorStory(userId, storyId);
  if (!story) return null;

  const unique = [...new Set(assetIds)].filter((id) => id.length > 0);
  const accepted = unique.slice(0, DIRECTOR_RESOURCE_IMPORT_MAX);
  /*
   * 超出上限的**进 skipped,不静默丢**:路由层的 zod 已经按同一个数拦过一道,
   * 走到这里还超了说明调用方是别人(agent 工具之类)。丢了不说,调用方会以为
   * 全都进了池子。两个数组都保持请求顺序,所以溢出的那截在最后拼。
   */
  const overflow = unique.slice(DIRECTOR_RESOURCE_IMPORT_MAX);
  const imported: string[] = [];
  const skipped: string[] = [];
  if (accepted.length === 0) return { imported, skipped: overflow };

  /* 鉴权 + 快照数据一次取齐;取不到 = 不可见,与「不存在」对调用方等价。 */
  const found = await Promise.all(
    accepted.map((assetId) =>
      getLibraryAsset(userId, assetId, { ownerId: opts?.ownerId })
    )
  );

  const values: (typeof directorStoryResource.$inferInsert)[] = [];

  accepted.forEach((assetId, index) => {
    const item = found[index];
    if (!item) {
      skipped.push(assetId);
      return;
    }
    imported.push(assetId);
    values.push({
      id: `dsr_${getUuid()}`,
      userId,
      storyId,
      assetId,
      resourceType: kindOfAssetKind(item.kind),
      resourceUrl: item.url,
      resourceThumbnailUrl: item.thumbUrl,
      /*
       * 快照:时长以**秒**存(与 director_shot_version.resource_metadata 同形,
       * 读面再乘回 1000);后三样是展示位,理由见本文件「导入件的元数据快照」
       * 那段头注。undefined 的键不写进 JSON,读面按缺键处理。
       */
      resourceMetadata: {
        mediaType: item.kind,
        ...(item.width !== null ? { width: item.width } : {}),
        ...(item.height !== null ? { height: item.height } : {}),
        ...(item.durationMs !== null
          ? { duration: item.durationMs / 1000 }
          : {}),
        ...(item.prompt ? { prompt: item.prompt } : {}),
        /* 上传件的文件名住在这里(生成件基本为 null);右栏行名靠它。 */
        ...(item.title ? { title: item.title } : {}),
        ...(item.toolSlug ? { tool: item.toolSlug } : {}),
        ...(item.modelSlug ? { modelName: item.modelSlug } : {}),
        /* 只给音频写:图/视频上这一项没有意义,写了只会让快照多一个死键。 */
        ...(item.kind === 'audio' && audioCategory ? { audioCategory } : {}),
      },
      source: 'uploaded',
    });
  });

  if (values.length > 0) {
    await db()
      .insert(directorStoryResource)
      .values(values)
      .onConflictDoNothing({
        /*
         * 冲突目标必须连索引谓词一起给:`uq_director_story_resource_live` 是
         * 部分索引,只给列名 PG 推不到它(会报 "no unique or exclusion
         * constraint matching the ON CONFLICT specification")。
         */
        target: [directorStoryResource.storyId, directorStoryResource.assetId],
        where: isNull(directorStoryResource.deletedAt),
      });
  }

  return { imported, skipped: [...skipped, ...overflow] };
}

/**
 * 把导入件移出故事素材池 —— 软删,`deleted_at` 唯一的写入方(0080)。
 *
 * ## 为什么必须有这一支
 *
 * 没有它,`deleted_at` 与那条**只对活行生效**的部分唯一索引就是一套没有写入方
 * 的设计:索引形状是对的,但它要治的那个场景(「移出池子再加回来」)在生产里
 * 根本触发不了。而误导入是一次点击 24 条的事 —— 选错了就永久躺在这个故事的
 * 池子里,列表越用越脏,`Unused` 档首当其冲。
 *
 * ## 只管导入件
 *
 * 读面给的资源 id 有五种前缀,这里**只认 `import:`**(带不带前缀都收,下面剥掉
 * 再比)。前三段各有各的移出语义:生成件删不得(生成过就是生成过,而且失败三
 * 件套要靠它),镜头版本走删版本,时间轴 clip 走删 clip。一个钮做四件事的结果
 * 是每一件都做不对。
 *
 * ## 幂等
 *
 * `deleted_at IS NULL` 让重放第二次影响 0 行、回空数组 —— 与 import 那边
 * 「已经在池子里也算 imported」的取舍**相反**,是有意的:移出的用户意图是
 * 「让它不在」,第二次点本来就该无事发生。
 *
 * 属主收口两道:`getDirectorStory` 先验 story 是你的且没软删,where 里再显式带
 * `user_id` —— 与本文件其余读写面同一条纪律,别只靠外键(外键只看行在不在)。
 */
export async function removeDirectorStoryResources(
  userId: string,
  storyId: string,
  resourceIds: string[]
): Promise<string[] | null> {
  const story = await getDirectorStory(userId, storyId);
  if (!story) return null;

  /* 读面发的是 `import:<dsr_…>`;调用方回传原样或剥好的都收。 */
  const rowIds = [
    ...new Set(
      resourceIds
        .map((id) => (id.startsWith('import:') ? id.slice(7) : id))
        .filter((id) => id.length > 0)
    ),
  ];
  if (rowIds.length === 0) return [];

  const rows = (await db()
    .update(directorStoryResource)
    .set({ deletedAt: new Date() })
    .where(
      and(
        eq(directorStoryResource.userId, userId),
        eq(directorStoryResource.storyId, storyId),
        inArray(directorStoryResource.id, rowIds),
        isNull(directorStoryResource.deletedAt)
      )
    )
    .returning({ id: directorStoryResource.id })) as { id: string }[];

  return rows.map((row) => row.id);
}

/* ------------------------------------------------------------------ */
/* 失败行的 Retry                                                      */
/* ------------------------------------------------------------------ */

export interface DirectorRetryTarget {
  capability: string;
  canonicalModelId: string;
  input: unknown;
  tool: string | null;
}

/**
 * 取一单**失败的、属于本故事的** job 的原始受理参数,供重投。
 *
 * 为什么读 `job.input` 直接重投,而不是走表单再解析一遍:`job.input` 就是
 * 当初 `form.resolve()` 出来的**已归一化参数**,连价目档位都定死了 ——
 * 表单层只负责把 UI 值翻成这个 input,重试用不着它。
 *
 * 返回 null = 不是本故事的单 / 不是失败态 / 不属于该用户(三者对调用方
 * 等价:这一单不能重投)。
 */
export async function getDirectorRetryTarget(
  userId: string,
  storyId: string,
  jobId: string
): Promise<DirectorRetryTarget | null> {
  const rows = (await db()
    .select({
      state: job.state,
      input: job.input,
      capability: job.capability,
      canonicalModelId: job.canonicalModelId,
    })
    .from(job)
    .where(and(eq(job.id, jobId), eq(job.createdByUserId, userId)))
    .limit(1)) as {
    state: string;
    input: string;
    capability: string;
    canonicalModelId: string;
  }[];
  const row = rows[0];
  if (!row) return null;
  if (JOB_STATE_STATUS[row.state] !== 'failed') return null;

  const tag = directorTagOfJobInput(row.input);
  if (!tag || tag.storyId !== storyId || tag.canvasNodeId) return null;

  let input: unknown;
  try {
    input = JSON.parse(row.input);
  } catch {
    return null;
  }
  return {
    capability: row.capability,
    canonicalModelId: row.canonicalModelId,
    input,
    tool: tag.tool,
  };
}
