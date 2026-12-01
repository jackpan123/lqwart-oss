/**
 * 进行中 job 列表(GET /api/jobs/active 的查询层;2026-08-19)。
 *
 * 用途只有一个:工作台占位卡的断线补账。trackedJobs 是组件内存态,切到
 * 别的工具再回来(路由卸载/重挂)占位卡就没了,而 job 还在供应商那边跑,
 * 几分钟后成品默默落进网格 —— 用户中间这段时间以为提交丢了。挂载时按
 * 本查询还原,LiveGenerationCell 自己的轮询会把已终态的格子收掉,所以
 * 这里只需要「非终态 + 近期」两个谓词,不必精确到秒。
 *
 * join canonical_model 拿 displayName:占位卡上写的是模型名,让两个域的
 * 工作台各自去池里反查(motion 池 / i2v 池 / 单模型面)等于把同一张映射
 * 抄三遍。查不到(模型下架)回落 canonicalModelId —— 卡片不至于空标题。
 *
 * 消费方只有工作台(image-suite / video-suite 的 workbench),Director 有它
 * 自己的一套在途态,不打这个端点 —— 所以从这里排掉 Director 的单不会让任何
 * 面少一张卡,理由见下面 `NOT_DIRECTOR_JOB`。
 */
import 'server-only';

import { and, desc, eq, gt, inArray, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import { canonicalModel, job } from '@/config/db/schema';
import type { ActiveJobSummary } from '@/shared/contracts/job-progress';

/**
 * 用户视角「还在转」的状态。QUARANTINED(隔离待人工)不含 —— 还原它只会
 * 得到一张永远转圈的卡;SUSPENDED 含(断点续跑,用户等的还是同一单)。
 * 终态(SUCCEEDED/FAILED/CANCELED/EXPIRED)自然不在列。
 */
const ACTIVE_STATES = [
  'ACCEPTED',
  'QUEUED',
  'DISPATCHING',
  'RUNNING',
  'RECONCILING',
  'SUSPENDED',
] as const;

/** 补账窗口:超过一天的非终态 job 是 reconciler 的事,不是占位卡的事。 */
const WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * 「这一单不是 Director story 里下的」—— 与资产库读面那条
 * `notDirectorStoryAssetWhere()`(models/media-asset.ts)是同一件事的**在途侧**
 * (2026-09-07)。
 *
 * ## 为什么在途单也要排
 *
 * primary / intermediate 两池),可用户在 Director 里点一次生成,`/suite/video`
 * 的右面板照样凭空冒出一张「生成中」占位卡,转几分钟之后什么都不留 —— 成品落进
 * story 池,不落库。**看得见开头、看不见结尾**比两边都看得见更糟:用户会以为
 * 工作台把他刚生成的东西弄丢了,而这个端点存在的全部理由恰恰是消除那种误会
 * (见文件头注)。所以两条谓词必须一起加,不许只加落地那条。
 *
 * ## 为什么是列上的条件,不是 NOT EXISTS
 *
 * `job_id` 恒 NULL、innerJoin 会把它们整批静默抹掉,所以只能写 NOT EXISTS。
 * 这里本来就站在 job 表上,直接判列即可。打标位是
 * `job.input.toolParams.directorStoryId`(Director 提交面唯一的打标位,见
 * models/director-media-tools.ts),不是 Director 下的单这串子串压根不存在,
 * substring 匹配不到回 NULL。
 *
 * 方向也记一笔:打标缺失 / input 畸形 → NULL → 判为「不是 Director 的单」→ 照常
 * 出占位卡。这是安全的那一侧 —— 多冒一张卡用户刷新就没了,少冒一张卡就是本文件
 * 要修的那个 bug 又回来了。
 *
 * 顺带:0076 那条部分索引(`WHERE … IS NOT NULL`)帮不上这条,我们要的正是它的
 * 补集;本查询靠 owner + created_at 那条索引收窄,够用,别为它再加索引。
 *
 * `substring(input from '"directorStoryId":"([^"]{1,100})"')` **这串 SQL 表达式**
 *   - `models/director-resources.ts` 的 `loadTaggedJobs()`(等值谓词);
 *   - 迁移 `0076_director_story_resources.sql` 的 `idx_job_director_story`
 *     (索引键与 `WHERE … IS NOT NULL` 那条部分条件里各出现一次,是两行);
 *   - `models/media-asset.ts` 的 `notDirectorStoryAssetWhere()`(落地侧);
 *   - 这里(在途侧)。
 * 规划器按**表达式文本**匹配表达式索引,改一个字 0076 那条索引就白建 —— 0076
 * 的头注写的就是这句。改任意一处,四处一起改。
 *
 * 措辞要抠一下:**四处说的是这串正则,不是「全仓只有四处读这个打标位」。**
 * grep `directorStoryId` 会捞到六处,另外两处是**别的形态**,吃不到 0076 的
 *   - `models/director-board.ts` 的 `reconcileDirectorGenerations()`
 *     用 `job.input LIKE '%"directorStoryId":"<id>"%'` 粗筛 + JS 精筛(前置
 *     通配注定全扫,靠 owner + 7 天窗收窄,是有意的两段式);
 *   - `models/director-anchors.ts` 的 `adoptableAnchorJobs()` 是 JS 侧
 *     `row.input.includes(…)` 预筛,压根不进 SQL。
 * 想统一形态之前先读那两处自己的注 —— 它们各有不改的理由。改这串正则时
 * 只需同步那四处 SQL;这两处只在打标位本身(键名 / 它在 `toolParams` 下的
 * 位置)变动时才要跟着改。
 */
const NOT_DIRECTOR_JOB = sql`substring(${job.input} from '"directorStoryId":"([^"]{1,100})"') IS NULL`;

export async function listActiveJobs(params: {
  userId: string;
  mediaType: 'image' | 'video' | 'audio';
  limit?: number;
}): Promise<ActiveJobSummary[]> {
  const since = new Date(Date.now() - WINDOW_MS);
  const rows = await db()
    .select({
      jobId: job.id,
      createdAt: job.createdAt,
      canonicalModelId: job.canonicalModelId,
      displayName: canonicalModel.displayName,
    })
    .from(job)
    .leftJoin(canonicalModel, eq(job.canonicalModelId, canonicalModel.id))
    .where(
      and(
        eq(job.ownerId, params.userId),
        eq(job.mediaType, params.mediaType),
        inArray(job.state, [...ACTIVE_STATES]),
        gt(job.createdAt, since),
        NOT_DIRECTOR_JOB
      )
    )
    .orderBy(desc(job.createdAt))
    .limit(params.limit ?? 12);

  return rows.map(
    (row: {
      jobId: string;
      createdAt: Date;
      canonicalModelId: string;
      displayName: string | null;
    }) => ({
      jobId: row.jobId,
      modelName: row.displayName ?? row.canonicalModelId,
      createdAt: row.createdAt.getTime(),
    })
  );
}
