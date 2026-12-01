/**
 * Director project / story 的读写面(P1)。
 *
 * 属主校验全部在 where 里做(别人的 id 与不存在同为 null);软删 =
 * `deleted_at` 置时,列表面恒带 `isNull(deletedAt)`。project 删除时
 * 其下 story 靠复合外键 CASCADE 一并硬删——但 P1 走软删,不触发级联,
 * 恢复窗口留给运维。
 */
import 'server-only';

import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import {
  creativeEntity,
  directorProject,
  directorSeriesDoc,
  directorStory,
  directorStoryEntity,
} from '@/config/db/schema';
import { videoFrameUrl } from '@/shared/blocks/image-suite/asset-url';
import {
  DirectorAspectRatio,
  DirectorRenderTier,
  type DirectorEpisodeNotesPatchInput,
  type DirectorEpisodeSummary,
  type DirectorProject,
  type DirectorStory,
  type DirectorStoryRenderLockInput,
} from '@/shared/contracts/director';
import {
  parseDirectorStoryboardPlan,
  type DirectorStoryboardPlan,
} from '@/shared/contracts/director-scene-plan';
import type { DirectorSeriesPayload } from '@/shared/contracts/director-script';
import {
  directorSeriesPlan,
  normalizeScriptEpisodes,
  plannedEpisodeBrief,
} from '@/shared/lib/director-series-plan';
import { getUuid } from '@/shared/lib/hash';

/** 单用户 project 数上限:入口页是横排卡片轨,不是无限列表。 */
export const DIRECTOR_PROJECT_MAX = 100;

interface ProjectRow {
  id: string;
  name: string;
  /** 0107:整部剧的设定圣经;单体项目为 null。 */
  seriesBible: string | null;
  createdAt: Date;
  updatedAt: Date;
}

interface StoryRow {
  id: string;
  projectId: string;
  title: string;
  brief: string;
  /** 0064:未锁为 null;列上无 CHECK,值域在契约层收口(见 storyToContract)。 */
  aspectRatio: string | null;
  renderTier: string | null;
  dialogueLanguage: string | null;
  styleId: string | null;
  /** 0148:分镜方案 jsonb;值域在契约层收口(parseDirectorStoryboardPlan)。 */
  storyboardPlan?: unknown;
  /** 0107:多集连载编号与两本文本;单体片四列全 null。 */
  seasonNo: number | null;
  episodeNo: number | null;
  recapText: string | null;
  cliffhangerText: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const PROJECT_COLUMNS = {
  id: directorProject.id,
  name: directorProject.name,
  seriesBible: directorProject.seriesBible,
  createdAt: directorProject.createdAt,
  updatedAt: directorProject.updatedAt,
};

const STORY_COLUMNS = {
  id: directorStory.id,
  projectId: directorStory.projectId,
  title: directorStory.title,
  brief: directorStory.brief,
  aspectRatio: directorStory.aspectRatio,
  renderTier: directorStory.renderTier,
  dialogueLanguage: directorStory.dialogueLanguage,
  styleId: directorStory.styleId,
  storyboardPlan: directorStory.storyboardPlan,
  seasonNo: directorStory.seasonNo,
  episodeNo: directorStory.episodeNo,
  recapText: directorStory.recapText,
  cliffhangerText: directorStory.cliffhangerText,
  createdAt: directorStory.createdAt,
  updatedAt: directorStory.updatedAt,
};

/*
 * `db().execute(sql…)` 的行包随驱动分叉:postgres-js(Worker)直接回行数组,
 * node-postgres(Node)与 pglite(测试)回 `{ rows }`。裸 SQL 读面统一过这一层,别让每条查询各自猜。
 */
function rowsOf<T>(result: unknown): T[] {
  if (Array.isArray(result)) return result as T[];
  return ((result as { rows?: T[] } | null)?.rows ?? []) as T[];
}

function projectToContract(
  row: ProjectRow,
  latestStoryId: string | null = null,
  coverUrl: string | null = null,
  episodeCount: number | null = null
): DirectorProject {
  return {
    id: row.id,
    name: row.name,
    createdAt: row.createdAt.getTime(),
    updatedAt: row.updatedAt.getTime(),
    latestStoryId,
    coverUrl,
    seriesBible: row.seriesBible ?? null,
    episodeCount,
  };
}

function storyToContract(row: StoryRow): DirectorStory {
  return {
    id: row.id,
    projectId: row.projectId,
    title: row.title,
    brief: row.brief,
    /*
     * 值域在读面收口:列上没有 CHECK(0064 头注),脏值(手工改库/未来
     * 扩档回滚)一律当「未锁」而不是原样透出去 —— 透出去的下一站是
     * DirectorStory.parse(),枚举外的串会把整个 story 读面打成 500。
     */
    aspectRatio: DirectorAspectRatio.safeParse(row.aspectRatio).data ?? null,
    renderTier: DirectorRenderTier.safeParse(row.renderTier).data ?? null,
    dialogueLanguage: row.dialogueLanguage ?? null,
    styleId: row.styleId ?? null,
    storyboardPlan: parseDirectorStoryboardPlan(row.storyboardPlan),
    seasonNo: row.seasonNo ?? null,
    episodeNo: row.episodeNo ?? null,
    recapText: row.recapText ?? null,
    cliffhangerText: row.cliffhangerText ?? null,
    createdAt: row.createdAt.getTime(),
    updatedAt: row.updatedAt.getTime(),
  };
}

/** 入口页项目轨:按最近编辑排,附每个项目的最新 story(卡片直链目标)。 */
export async function listDirectorProjects(
  userId: string
): Promise<DirectorProject[]> {
  const rows = (await db()
    .select(PROJECT_COLUMNS)
    .from(directorProject)
    .where(
      and(eq(directorProject.userId, userId), isNull(directorProject.deletedAt))
    )
    .orderBy(desc(directorProject.updatedAt))
    .limit(DIRECTOR_PROJECT_MAX)) as ProjectRow[];
  if (!rows.length) return [];

  const stories = (await db()
    .select({
      id: directorStory.id,
      projectId: directorStory.projectId,
      episodeNo: directorStory.episodeNo,
    })
    .from(directorStory)
    .where(
      and(eq(directorStory.userId, userId), isNull(directorStory.deletedAt))
    )
    .orderBy(desc(directorStory.createdAt))
    .limit(1000)) as Array<{
    id: string;
    projectId: string;
    episodeNo: number | null;
  }>;
  const latestByProject = new Map<string, string>();
  /* 剧集卡片的集数徽标:每 project 存活且带集号的 story 数(0107)。 */
  const episodeCountByProject = new Map<string, number>();
  for (const story of stories) {
    if (!latestByProject.has(story.projectId)) {
      latestByProject.set(story.projectId, story.id);
    }
    if (story.episodeNo !== null) {
      episodeCountByProject.set(
        story.projectId,
        (episodeCountByProject.get(story.projectId) ?? 0) + 1
      );
    }
  }

  /*
   * 封面(批④,项目切换器):每个 story 取**第一个镜头的激活版本**。
   *
   * 三条纪律都在这一句 SQL 里(对抗审查实锤):
   * - `DISTINCT ON (story_id)` ⇒ 每 story 恒一行,不是一个全局 limit 窗口
   *   (升序全局窗口会被最老的项目吃满,把正在编辑的项目饿死);
   * - join shot/scene 并查它们的 deleted_at ⇒ 被删镜头的版本行(软删不
   *   级联到 version)不会永久占着封面;
   * - `v.id = s.active_version_id` + 按 scene/shot 的 sort_order 排 ⇒ 取的
   *   是「板上第一个镜头此刻展示的画面」,而不是最早生成的那条废弃版本。
   */
  const latestStoryIds = Array.from(latestByProject.values());
  const coverByStory = new Map<string, string>();
  if (latestStoryIds.length > 0) {
    const covers = rowsOf<{
      story_id: string;
      type: string;
      resource_url: string;
      resource_thumbnail_url: string | null;
    }>(
      await db().execute(sql`
      SELECT DISTINCT ON (v.story_id)
        v.story_id AS story_id,
        v.type AS type,
        v.resource_url AS resource_url,
        v.resource_thumbnail_url AS resource_thumbnail_url
      FROM director_shot_version v
      JOIN director_shot s
        ON s.id = v.shot_id AND s.deleted_at IS NULL
      JOIN director_scene sc
        ON sc.id = s.scene_id AND sc.deleted_at IS NULL
      WHERE v.user_id = ${userId}
        AND v.deleted_at IS NULL
        AND v.id = s.active_version_id
        AND v.story_id IN (${sql.join(
          latestStoryIds.map((id) => sql`${id}`),
          sql`, `
        )})
      ORDER BY v.story_id, sc.sort_order, s.sort_order
    `)
    );
    for (const row of covers) {
      /*
       * 视频没有缩略时走 CF 边缘取帧 —— 直接把 mp4 URL 当 40px 封面
       * 会让一个下拉菜单去拉几 MB 视频(asset-url.ts 头注的既有纪律)。
       */
      coverByStory.set(
        row.story_id,
        row.resource_thumbnail_url ??
          (row.type === 'video'
            ? videoFrameUrl(row.resource_url, 96)
            : row.resource_url)
      );
    }
  }

  return rows.map((row) => {
    const storyId = latestByProject.get(row.id) ?? null;
    return projectToContract(
      row,
      storyId,
      storyId ? (coverByStory.get(storyId) ?? null) : null,
      episodeCountByProject.get(row.id) ?? null
    );
  });
}

export async function getDirectorProject(
  userId: string,
  id: string
): Promise<DirectorProject | null> {
  const rows = (await db()
    .select(PROJECT_COLUMNS)
    .from(directorProject)
    .where(
      and(
        eq(directorProject.userId, userId),
        eq(directorProject.id, id),
        isNull(directorProject.deletedAt)
      )
    )
    .limit(1)) as ProjectRow[];
  return rows[0] ? projectToContract(rows[0]) : null;
}

/** 新建 project。上限已满回 null,路由翻 409。 */
export async function createDirectorProject(
  userId: string,
  name: string
): Promise<DirectorProject | null> {
  const existing = await db()
    .select({ id: directorProject.id })
    .from(directorProject)
    .where(
      and(eq(directorProject.userId, userId), isNull(directorProject.deletedAt))
    )
    .limit(DIRECTOR_PROJECT_MAX + 1);
  if (existing.length >= DIRECTOR_PROJECT_MAX) return null;

  const [row] = (await db()
    .insert(directorProject)
    .values({ id: `dpr_${getUuid()}`, userId, name: name.trim() })
    .returning(PROJECT_COLUMNS)) as ProjectRow[];
  return projectToContract(row);
}

export async function renameDirectorProject(
  userId: string,
  id: string,
  name: string
): Promise<DirectorProject | null> {
  const rows = (await db()
    .update(directorProject)
    .set({ name: name.trim() })
    .where(
      and(
        eq(directorProject.userId, userId),
        eq(directorProject.id, id),
        isNull(directorProject.deletedAt)
      )
    )
    .returning(PROJECT_COLUMNS)) as ProjectRow[];
  return rows[0] ? projectToContract(rows[0]) : null;
}

/** 软删 project(其下 story 同步软删,读面即刻消失)。 */
export async function softDeleteDirectorProject(
  userId: string,
  id: string
): Promise<boolean> {
  const now = /* @__PURE__ */ new Date();
  const rows = await db()
    .update(directorProject)
    .set({ deletedAt: now })
    .where(
      and(
        eq(directorProject.userId, userId),
        eq(directorProject.id, id),
        isNull(directorProject.deletedAt)
      )
    )
    .returning({ id: directorProject.id });
  if (!rows.length) return false;

  await db()
    .update(directorStory)
    .set({ deletedAt: now })
    .where(
      and(
        eq(directorStory.userId, userId),
        eq(directorStory.projectId, id),
        isNull(directorStory.deletedAt)
      )
    );
  return true;
}

/**
 * 入口提交:建 story;不带 projectId 时先建 project(名字从 brief 头部
 * 截取,P4 的 agent 环上线后由它改成语义命名)。带 projectId 但查无此
 * project(含别人的)回 null,路由翻 validation。
 */
export class DirectorCharacterReferenceError extends Error {
  constructor() {
    super(
      'selected characters are unavailable — select saved characters from your library'
    );
  }
}

async function validateCharacterReferences(
  tx: any,
  userId: string,
  ids: string[] = []
) {
  const unique = [...new Set(ids)];
  if (!unique.length) return unique;
  if (unique.length > 16) throw new DirectorCharacterReferenceError();
  const owned = await tx
    .select({ id: creativeEntity.id })
    .from(creativeEntity)
    .where(
      and(
        eq(creativeEntity.userId, userId),
        eq(creativeEntity.kind, 'character'),
        inArray(creativeEntity.id, unique)
      )
    )
    .for('share');
  if (owned.length !== unique.length)
    throw new DirectorCharacterReferenceError();
  return unique;
}

async function bindCharacterReferences(
  tx: any,
  userId: string,
  storyId: string,
  ids: string[]
) {
  if (ids.length)
    await tx
      .insert(directorStoryEntity)
      .values(
        ids.map((entityId) => ({
          id: `dse_${getUuid()}`,
          userId,
          storyId,
          entityId,
        }))
      )
      .onConflictDoNothing();
}

export async function createDirectorStory(
  userId: string,
  input: {
    brief: string;
    projectId?: string;
    title?: string;
    entityIds?: string[];
  }
): Promise<{ project: DirectorProject; story: DirectorStory } | null> {
  return db().transaction(async (tx: any) => {
    const entityIds = await validateCharacterReferences(
      tx,
      userId,
      input.entityIds
    );
    let project: DirectorProject;
    if (input.projectId) {
      const rows = await tx
        .select(PROJECT_COLUMNS)
        .from(directorProject)
        .where(
          and(
            eq(directorProject.userId, userId),
            eq(directorProject.id, input.projectId),
            isNull(directorProject.deletedAt)
          )
        )
        .limit(1)
        .for('update');
      if (!rows[0]) return null;
      project = projectToContract(rows[0]);
    } else {
      const existing = await tx
        .select({ id: directorProject.id })
        .from(directorProject)
        .where(
          and(
            eq(directorProject.userId, userId),
            isNull(directorProject.deletedAt)
          )
        )
        .limit(DIRECTOR_PROJECT_MAX);
      if (existing.length >= DIRECTOR_PROJECT_MAX) return null;
      const derived =
        input.title?.trim() ||
        input.brief.replace(/\s+/g, ' ').trim().slice(0, 60) ||
        'Untitled';
      const [row] = await tx
        .insert(directorProject)
        .values({ id: `dpr_${getUuid()}`, userId, name: derived })
        .returning(PROJECT_COLUMNS);
      project = projectToContract(row);
    }
    const [row] = await tx
      .insert(directorStory)
      .values({
        id: `dst_${getUuid()}`,
        userId,
        projectId: project.id,
        title: project.name,
        brief: input.brief,
      })
      .returning(STORY_COLUMNS);
    await bindCharacterReferences(tx, userId, row.id, entityIds);
    await tx
      .update(directorProject)
      .set({ updatedAt: sql`now()` })
      .where(eq(directorProject.id, project.id));
    return { project, story: storyToContract(row) };
  });
}

export async function getDirectorStory(
  userId: string,
  id: string
): Promise<DirectorStory | null> {
  const rows = (await db()
    .select(STORY_COLUMNS)
    .from(directorStory)
    .where(
      and(
        eq(directorStory.userId, userId),
        eq(directorStory.id, id),
        isNull(directorStory.deletedAt)
      )
    )
    .limit(1)) as StoryRow[];
  return rows[0] ? storyToContract(rows[0]) : null;
}

/**
 * 锁画幅 / 渲染档(0064)。只写**显式给出**的列 —— 传 undefined 的那一列
 * 保持原值,不会被顺手清成 null(agent 只锁画幅时不该把渲染档抹掉)。
 * 查无此 story(含别人的、已软删的)回 null,与本文件其余读写面同口径。
 */
export async function patchDirectorStoryRenderLock(
  userId: string,
  storyId: string,
  input: DirectorStoryRenderLockInput
): Promise<DirectorStory | null> {
  const patch: Record<string, unknown> = {};
  if (input.aspectRatio !== undefined) patch.aspectRatio = input.aspectRatio;
  if (input.renderTier !== undefined) patch.renderTier = input.renderTier;
  if (input.dialogueLanguage !== undefined)
    patch.dialogueLanguage = input.dialogueLanguage;
  if (input.styleId !== undefined) patch.styleId = input.styleId;
  // 空补丁不发 UPDATE:drizzle 的 set({}) 会拼出语法错误的 SQL。
  if (Object.keys(patch).length === 0) return null;

  const rows = (await db()
    .update(directorStory)
    .set(patch)
    .where(
      and(
        eq(directorStory.userId, userId),
        eq(directorStory.id, storyId),
        isNull(directorStory.deletedAt)
      )
    )
    .returning(STORY_COLUMNS)) as StoryRow[];
  return rows[0] ? storyToContract(rows[0]) : null;
}

/**
 * 分镜方案(0148,LQW-326):分镜方案卡「确认并继续」的答复整体覆盖写入。
 * 查无此 story(含别人的、已软删的)回 null。
 */
export async function setDirectorStoryboardPlan(
  userId: string,
  storyId: string,
  plan: DirectorStoryboardPlan
): Promise<DirectorStory | null> {
  const rows = (await db()
    .update(directorStory)
    .set({ storyboardPlan: plan })
    .where(
      and(
        eq(directorStory.userId, userId),
        eq(directorStory.id, storyId),
        isNull(directorStory.deletedAt)
      )
    )
    .returning(STORY_COLUMNS)) as StoryRow[];
  return rows[0] ? storyToContract(rows[0]) : null;
}

/**
 * 就地改名(顶栏那只输入框)。
 *
 * **两张表一起写**:我们的模型是「一条 brief = 一个 project + 一条 story」,
 * 编辑器顶栏显示的是 `story.title`,而主页的项目卡显示的是 `project.name`。
 * 此前改名只写了 project.name —— 顶栏读的却是 story.title,于是用户改完名字
 * 一重拉就**弹回旧名**,看起来像"改名根本没生效"。两个都写,每一面才一致。
 *
 * story 的 UPDATE 带属主 + 未软删闸(与本文件其余写面同口径);project 那条
 * 跟着 story 查出来的 projectId 走,同样带属主闸。查无此 story 回 null。
 *
 * `skipProjectRename`(0107):剧集的一集改名**绝不**动 project.name ——
 * 剧名是整部剧的,改「EP3」不能顺手把剧名也改成「EP3」。
 */
export async function renameDirectorStory(
  userId: string,
  storyId: string,
  title: string,
  options: { skipProjectRename?: boolean } = {}
): Promise<DirectorStory | null> {
  const rows = (await db()
    .update(directorStory)
    .set({ title })
    .where(
      and(
        eq(directorStory.userId, userId),
        eq(directorStory.id, storyId),
        isNull(directorStory.deletedAt)
      )
    )
    .returning(STORY_COLUMNS)) as StoryRow[];
  const story = rows[0] ? storyToContract(rows[0]) : null;
  if (!story) return null;

  if (options.skipProjectRename) return story;

  /* 容器名跟着走。这一步失败不该让改名整体失败(顶栏已经改对了),
     所以不抛 —— 主页卡片下次重拉时会落后一轮,而不是整条改名回滚。 */
  await db()
    .update(directorProject)
    .set({ name: title })
    .where(
      and(
        eq(directorProject.userId, userId),
        eq(directorProject.id, story.projectId),
        isNull(directorProject.deletedAt)
      )
    );
  return story;
}

/** project 下的 story 列表(P2 编辑器「切换 story」用,P1 先供计数)。 */
export async function listDirectorStories(
  userId: string,
  projectId: string
): Promise<DirectorStory[]> {
  const rows = (await db()
    .select(STORY_COLUMNS)
    .from(directorStory)
    .where(
      and(
        eq(directorStory.userId, userId),
        eq(directorStory.projectId, projectId),
        isNull(directorStory.deletedAt)
      )
    )
    .orderBy(desc(directorStory.createdAt))
    .limit(200)) as StoryRow[];
  return rows.map(storyToContract);
}

/* ------------------------------------------------------------------ */
/* Series 多集连载(0107,ADR 0008):Episode = director_story 加编号。  */
/* ------------------------------------------------------------------ */

/**
 * 集级 brief 的硬夹(0107):拼装材料含 series_bible 与近 3 集 recap,
 * 都是用户可写的长文本,不夹会把 agent 首轮 user_message 灌爆。
 */
export const DIRECTOR_EPISODE_BRIEF_MAX = 4000;

/** 建下一集时的「上一集」:编号最大的一集优先,都没有编号时取最新建的。 */
type PreviousEpisodeRow = Pick<
  StoryRow,
  'id' | 'aspectRatio' | 'renderTier' | 'cliffhangerText'
>;

function assembleEpisodeBrief(params: {
  episodeNo: number;
  seriesName: string;
  seriesBible: string | null;
  /** 近 3 集的(集号, recap),按集号升序传进来。 */
  recaps: { episodeNo: number; recap: string }[];
  cliffhanger: string | null;
  userBrief?: string;
}): string {
  const parts = [`Episode ${params.episodeNo} of "${params.seriesName}".`];
  if (params.seriesBible?.trim()) {
    parts.push(`[Series bible]: ${params.seriesBible.trim()}`);
  }
  if (params.recaps.length > 0) {
    const soFar = params.recaps
      .map((r) => `EP${r.episodeNo}: ${r.recap.trim()}`)
      .join(' ');
    parts.push(`Story so far: ${soFar}`);
  }
  if (params.cliffhanger?.trim()) {
    parts.push(`Previously: ${params.cliffhanger.trim()}`);
  }
  // Reserve space for the actual episode, even when the bible/recaps are long.
  const current =
    `This episode: ${params.userBrief?.trim() || 'continue the story'}`.slice(
      0,
      2800
    );
  const contextBudget = DIRECTOR_EPISODE_BRIEF_MAX - current.length - 1;
  return `${parts.join(' ').slice(0, contextBudget)} ${current}`;
}

/**
 * 建一部剧的下一集(0107)。
 *
 * 集号分配:事务内 `SELECT … FOR UPDATE` 锁住 project 行 —— 并发建集在
 * 同一行上排队,第二个事务读到第一个已提交的新集,max+1 不会撞号;唯一
 * 索引 `uq_director_story_episode` 是兜底不是主路径。软删的集不占号
 * (索引与 max 都只数存活集),删掉 EP3 重建回来的还是 EP3。
 *
 * 继承:画幅锁 / 渲染档锁取「上一集」(编号最大者,无编号集时取最新一条
 * story)——竖屏短剧逐集保持 9:16,不该让 agent 每集重问一次。上一集绑在
 * `director_story_entity` 上的角色/场地整批复制给新集(ON CONFLICT DO
 * NOTHING 兜底),锚点连贯性正是定妆表存在的意义(0078 头注)。
 *
 * 集级 brief 模板(series 名 + series bible + 近 3 集 recap + 上集钩子 +
 * 用户输入)见 `assembleEpisodeBrief`,硬夹 4000 字。
 *
 * 单体片兼容:project 里一条编号集都没有时,第一集就是 EP1;那条单体
 * story 保持无编号(不回填),列表排在编号集之后。
 *
 * 查无此 project(含别人的、已软删的)回 null,路由翻 validation。
 */
export async function createDirectorEpisode(
  userId: string,
  projectId: string,
  input: { brief?: string; title?: string; autoMode?: boolean } = {}
): Promise<{ project: DirectorProject; story: DirectorStory } | null> {
  const created = await db().transaction((tx: any) =>
    insertDirectorEpisode(tx, userId, projectId, input)
  );
  return seedDirectorEpisode(userId, created, input.autoMode);
}

export class DirectorSeriesPlanCompleteError extends Error {
  constructor() {
    super('all planned episodes have already been created');
  }
}

async function insertDirectorEpisode(
  tx: any,
  userId: string,
  projectId: string,
  input: { brief?: string; title?: string; autoMode?: boolean }
): Promise<{ project: ProjectRow; story: StoryRow } | null> {
  const projects = (await tx
    .select(PROJECT_COLUMNS)
    .from(directorProject)
    .where(
      and(
        eq(directorProject.id, projectId),
        eq(directorProject.userId, userId),
        isNull(directorProject.deletedAt)
      )
    )
    .for('update')
    .limit(1)) as ProjectRow[];
  const project = projects[0];
  if (!project) return null;

  const [maxRow] = (await tx
    .select({ maxEpisode: sql<number | null>`max(${directorStory.episodeNo})` })
    .from(directorStory)
    .where(
      and(
        eq(directorStory.userId, userId),
        eq(directorStory.projectId, projectId),
        isNull(directorStory.deletedAt)
      )
    )) as { maxEpisode: number | null }[];
  const episodeNo = (maxRow?.maxEpisode ?? 0) + 1;
  const [doc] = await tx
    .select({
      parsedJson: directorSeriesDoc.parsedJson,
      episodeCount: directorSeriesDoc.episodeCount,
      episodeSeconds: directorSeriesDoc.episodeSeconds,
      outline: directorSeriesDoc.outline,
      fullText: directorSeriesDoc.fullText,
    })
    .from(directorSeriesDoc)
    .where(
      and(
        eq(directorSeriesDoc.userId, userId),
        eq(directorSeriesDoc.projectId, projectId)
      )
    )
    .limit(1);
  const plan = doc ? directorSeriesPlan(doc) : null;
  if (plan?.episodeCount && episodeNo > plan.episodeCount) {
    throw new DirectorSeriesPlanCompleteError();
  }
  const planned = plan?.episodes.find((episode) => episode.index === episodeNo);
  const brief = [
    plan ? plannedEpisodeBrief(plan, episodeNo) : null,
    input.brief?.trim() ? `[Production notes]: ${input.brief.trim()}` : null,
  ]
    .filter(Boolean)
    .join('\n\n');

  const previousRows = (await tx
    .select({
      id: directorStory.id,
      aspectRatio: directorStory.aspectRatio,
      renderTier: directorStory.renderTier,
      cliffhangerText: directorStory.cliffhangerText,
    })
    .from(directorStory)
    .where(
      and(
        eq(directorStory.userId, userId),
        eq(directorStory.projectId, projectId),
        isNull(directorStory.deletedAt)
      )
    )
    .orderBy(
      sql`${directorStory.episodeNo} DESC NULLS LAST`,
      desc(directorStory.createdAt)
    )
    .limit(1)) as PreviousEpisodeRow[];
  const previous = previousRows[0] ?? null;

  const recapRows = (await tx
    .select({
      episodeNo: directorStory.episodeNo,
      recapText: directorStory.recapText,
    })
    .from(directorStory)
    .where(
      and(
        eq(directorStory.userId, userId),
        eq(directorStory.projectId, projectId),
        isNull(directorStory.deletedAt),
        sql`${directorStory.episodeNo} IS NOT NULL`,
        sql`${directorStory.recapText} IS NOT NULL`
      )
    )
    .orderBy(desc(directorStory.episodeNo))
    .limit(3)) as { episodeNo: number; recapText: string }[];

  const storyId = `dst_${getUuid()}`;
  const inserted = (await tx
    .insert(directorStory)
    .values({
      id: storyId,
      userId,
      projectId,
      title: input.title?.trim() || planned?.title || `Episode ${episodeNo}`,
      brief: assembleEpisodeBrief({
        episodeNo,
        seriesName: project.name || 'Untitled',
        seriesBible: project.seriesBible,
        recaps: recapRows
          .reverse()
          .map((row) => ({ episodeNo: row.episodeNo, recap: row.recapText })),
        cliffhanger: previous?.cliffhangerText ?? null,
        userBrief: plan ? brief : input.brief,
      }),
      aspectRatio: previous?.aspectRatio ?? null,
      renderTier: previous?.renderTier ?? null,
      seasonNo: 1,
      episodeNo,
    })
    .returning(STORY_COLUMNS)) as StoryRow[];

  if (previous) {
    const bindings = (await tx
      .select({ entityId: directorStoryEntity.entityId })
      .from(directorStoryEntity)
      .where(
        and(
          eq(directorStoryEntity.userId, userId),
          eq(directorStoryEntity.storyId, previous.id)
        )
      )) as { entityId: string }[];
    if (bindings.length > 0) {
      await tx
        .insert(directorStoryEntity)
        .values(
          bindings.map((binding) => ({
            id: `dse_${getUuid()}`,
            userId,
            storyId,
            entityId: binding.entityId,
          }))
        )
        .onConflictDoNothing();
    }
  }

  // project 的「最近编辑」跟着新集走(与 createDirectorStory 同口径)。
  await tx
    .update(directorProject)
    .set({ updatedAt: sql`now()` })
    .where(eq(directorProject.id, projectId));

  return { project, story: inserted[0] };
}

/** Project, long script and EP1 commit together: a lost script is not success. */
export async function createDirectorSeries(
  userId: string,
  input: {
    brief: string;
    autoMode?: boolean;
    series: DirectorSeriesPayload;
    entityIds?: string[];
  }
): Promise<{ project: DirectorProject; story: DirectorStory } | null> {
  const created = await db().transaction(async (tx: any) => {
    const entityIds = await validateCharacterReferences(
      tx,
      userId,
      input.entityIds
    );
    const existing = await tx
      .select({ id: directorProject.id })
      .from(directorProject)
      .where(
        and(
          eq(directorProject.userId, userId),
          isNull(directorProject.deletedAt)
        )
      )
      .limit(DIRECTOR_PROJECT_MAX);
    if (existing.length >= DIRECTOR_PROJECT_MAX) return null;
    const projectId = `dpr_${getUuid()}`;
    await tx.insert(directorProject).values({
      id: projectId,
      userId,
      name: input.series.name,
      seriesBible: input.series.bible || null,
    });
    await tx.insert(directorSeriesDoc).values({
      id: `dsd_${getUuid()}`,
      userId,
      projectId,
      title: input.series.name,
      outline: input.series.outline,
      fullText: input.series.scriptText ?? '',
      parsedJson: input.series.parsed
        ? normalizeScriptEpisodes(input.series.parsed)
        : null,
      episodeCount: input.series.episodeCount,
      episodeSeconds: input.series.episodeSeconds,
    });
    const episode = await insertDirectorEpisode(tx, userId, projectId, input);
    if (episode)
      await bindCharacterReferences(tx, userId, episode.story.id, entityIds);
    return episode;
  });
  return seedDirectorEpisode(userId, created, input.autoMode);
}

async function seedDirectorEpisode(
  userId: string,
  created: { project: ProjectRow; story: StoryRow } | null,
  autoMode?: boolean
): Promise<{ project: DirectorProject; story: DirectorStory } | null> {
  if (!created || !created.story) return null;

  /*
   * 播种顺序照 /api/director/stories POST:先 SCENE 1 + 占位镜头,再按
   * autoMode 种 agent 会话。两者都非致命 —— board GET 与会话懒建口各有
   * 兜底,进得去编辑器比一次播种成功更重要。动态导入:director-board /
   * director-agent 都反向 import 本文件(getDirectorStory),静态引就成环。
   */
  const { ensureDirectorBoardSeed } = await import('./director-board');
  try {
    await ensureDirectorBoardSeed(userId, created.story.id);
  } catch (seedErr) {
    console.warn('[models/director] episode seed failed (non-fatal)', seedErr);
  }
  if (autoMode !== undefined) {
    const { ensureDirectorAgentSession } = await import('./director-agent');
    try {
      await ensureDirectorAgentSession(userId, created.story.id, autoMode);
    } catch (modeErr) {
      console.warn(
        '[models/director] episode agent session seed failed (non-fatal)',
        modeErr
      );
    }
  }

  return {
    project: projectToContract(created.project),
    story: storyToContract(created.story),
  };
}

/**
 * 一部剧的集列表(0107):存活的 story 按 season/episode 升序(未编号的
 * 单体片排最后,按创建序),每集附镜头进度、最新导出状态与封面。
 * 查无此 project(含别人的)回 null —— 空剧回 `[]`,两码事。
 */
export async function listDirectorEpisodes(
  userId: string,
  projectId: string
): Promise<DirectorEpisodeSummary[] | null> {
  const project = await getDirectorProject(userId, projectId);
  if (!project) return null;

  const stories = (await db()
    .select(STORY_COLUMNS)
    .from(directorStory)
    .where(
      and(
        eq(directorStory.userId, userId),
        eq(directorStory.projectId, projectId),
        isNull(directorStory.deletedAt)
      )
    )
    .orderBy(
      sql`${directorStory.seasonNo} ASC NULLS LAST`,
      sql`${directorStory.episodeNo} ASC NULLS LAST`,
      directorStory.createdAt
    )
    .limit(200)) as StoryRow[];
  if (!stories.length) return [];

  const storyIds = stories.map((story) => story.id);
  const idList = sql.join(
    storyIds.map((id) => sql`${id}`),
    sql`, `
  );

  /* 成片进度只计激活视频,起始帧与已删场景不能冒充已拍镜头。 */
  const shotStats = rowsOf<{
    story_id: string;
    shot_count: number;
    rendered_count: number;
  }>(
    await db().execute(sql`
      SELECT
        s.story_id AS story_id,
        count(*)::int AS shot_count,
        count(v.id)::int AS rendered_count
      FROM director_shot s
      JOIN director_scene sc ON sc.id = s.scene_id AND sc.deleted_at IS NULL
      LEFT JOIN director_shot_version v
        ON v.id = s.active_version_id AND v.deleted_at IS NULL AND v.type = 'video'
      WHERE s.user_id = ${userId}
        AND s.deleted_at IS NULL
        AND s.story_id IN (${idList})
      GROUP BY s.story_id
    `)
  );
  const statsByStory = new Map(
    shotStats.map((row) => [
      row.story_id,
      { shotCount: row.shot_count, renderedShotCount: row.rendered_count },
    ])
  );

  /* 最新导出状态:每集一行,与项目封面同款的 DISTINCT ON 窗口。 */
  const exports = rowsOf<{
    id: string;
    story_id: string;
    status: string;
    stale: boolean;
  }>(
    await db().execute(sql`
      SELECT DISTINCT ON (story_id)
        id AS id,
        story_id AS story_id,
        status AS status,
        EXISTS (
          SELECT 1 FROM director_shot s
          JOIN director_scene sc ON sc.id = s.scene_id
          LEFT JOIN director_shot_version v ON v.id = s.active_version_id
          WHERE s.story_id = director_export.story_id AND s.user_id = ${userId}
            AND greatest(s.updated_at, s.deleted_at, sc.updated_at, sc.deleted_at, v.deleted_at) > director_export.created_at
        ) OR EXISTS (
          SELECT 1 FROM director_clip c
          WHERE c.story_id = director_export.story_id AND c.user_id = ${userId}
            AND greatest(c.updated_at, c.deleted_at) > director_export.created_at
        ) AS stale
      FROM director_export
      WHERE user_id = ${userId}
        AND story_id IN (${idList})
      ORDER BY story_id, created_at DESC
    `)
  );
  const exportByStory = new Map(exports.map((row) => [row.story_id, row]));

  /*
   * 封面:与 listDirectorProjects 同口径 —— 每集取「板上第一个镜头此刻
   * 展示的画面」(三条纪律见那处的头注,不再抄一遍)。
   */
  const covers = rowsOf<{
    story_id: string;
    type: string;
    resource_url: string;
    resource_thumbnail_url: string | null;
  }>(
    await db().execute(sql`
      SELECT DISTINCT ON (v.story_id)
        v.story_id AS story_id,
        v.type AS type,
        v.resource_url AS resource_url,
        v.resource_thumbnail_url AS resource_thumbnail_url
      FROM director_shot_version v
      JOIN director_shot s
        ON s.id = v.shot_id AND s.deleted_at IS NULL
      JOIN director_scene sc
        ON sc.id = s.scene_id AND sc.deleted_at IS NULL
      WHERE v.user_id = ${userId}
        AND v.deleted_at IS NULL
        AND v.id = s.active_version_id
        AND v.story_id IN (${idList})
      ORDER BY v.story_id, sc.sort_order, s.sort_order
    `)
  );
  const coverByStory = new Map<string, string>();
  for (const row of covers) {
    coverByStory.set(
      row.story_id,
      row.resource_thumbnail_url ??
        (row.type === 'video'
          ? videoFrameUrl(row.resource_url, 96)
          : row.resource_url)
    );
  }

  const incompletePreparations = new Set(
    rowsOf<{ story_id: string }>(
      await db().execute(sql`
    SELECT p.story_id FROM director_episode_preparation p
    LEFT JOIN director_production_run r ON r.id = p.run_id
    WHERE p.user_id = ${userId} AND p.story_id IN (${idList})
      AND (r.status IS DISTINCT FROM 'succeeded')
  `)
    ).map((row) => row.story_id)
  );

  return stories.map((row) => ({
    story: storyToContract(row),
    shotCount: statsByStory.get(row.id)?.shotCount ?? 0,
    renderedShotCount: statsByStory.get(row.id)?.renderedShotCount ?? 0,
    latestExportStatus: exportByStory.get(row.id)?.status ?? null,
    latestExportId: exportByStory.get(row.id)?.id ?? null,
    latestExportStale:
      (exportByStory.get(row.id)?.stale ?? false) ||
      incompletePreparations.has(row.id),
    coverUrl: coverByStory.get(row.id) ?? null,
  }));
}

/**
 * 写剧集的两本连载文本(0107):recap = 本集摘要,cliffhanger = 结尾钩子,
 * 建下一集时拼进集级 brief。只写**显式给出**的键;null / 空白串 = 清掉。
 * 与 patchDirectorStoryRenderLock 同口径:查无此 story 回 null,空补丁拒。
 */
export async function patchDirectorStoryEpisodeNotes(
  userId: string,
  storyId: string,
  input: DirectorEpisodeNotesPatchInput
): Promise<DirectorStory | null> {
  const patch: Record<string, unknown> = {};
  if (input.recapText !== undefined) {
    patch.recapText = input.recapText?.trim() || null;
  }
  if (input.cliffhangerText !== undefined) {
    patch.cliffhangerText = input.cliffhangerText?.trim() || null;
  }
  // 空补丁不发 UPDATE:drizzle 的 set({}) 会拼出语法错误的 SQL。
  if (Object.keys(patch).length === 0) return null;

  const rows = (await db()
    .update(directorStory)
    .set(patch)
    .where(
      and(
        eq(directorStory.userId, userId),
        eq(directorStory.id, storyId),
        isNull(directorStory.deletedAt),
        input.expectedNotes
          ? and(
              input.expectedNotes.recapText === null
                ? isNull(directorStory.recapText)
                : eq(directorStory.recapText, input.expectedNotes.recapText),
              input.expectedNotes.cliffhangerText === null
                ? isNull(directorStory.cliffhangerText)
                : eq(
                    directorStory.cliffhangerText,
                    input.expectedNotes.cliffhangerText
                  )
            )
          : undefined
      )
    )
    .returning(STORY_COLUMNS)) as StoryRow[];
  if (
    !rows[0] &&
    input.expectedNotes &&
    (await getDirectorStory(userId, storyId))
  ) {
    throw new DirectorEpisodeNotesConflictError();
  }
  return rows[0] ? storyToContract(rows[0]) : null;
}

export class DirectorEpisodeNotesConflictError extends Error {
  constructor() {
    super(
      'Episode notes changed while you were editing. Reload the saved notes before saving again.'
    );
  }
}

/**
 * agent 的 set_episode_meta 落点(S1):recap / cliffhanger 写本集
 * (director_story,与 patchDirectorStoryEpisodeNotes 同路径),bible 写
 * 整部剧(director_project.series_bible)。空串 / null = 清掉对应字段。
 * 与本文件其余写面同口径:查无此 story(含别人的、已软删的)回 null,
 * 三键全缺的空补丁也回 null。
 */
export async function patchDirectorEpisodeMeta(
  userId: string,
  storyId: string,
  input: {
    recap?: string | null;
    cliffhanger?: string | null;
    bible?: string | null;
  }
): Promise<DirectorStory | null> {
  const notes: { recapText?: string | null; cliffhangerText?: string | null } =
    {};
  if (input.recap !== undefined) notes.recapText = input.recap;
  if (input.cliffhanger !== undefined)
    notes.cliffhangerText = input.cliffhanger;
  if (Object.keys(notes).length === 0 && input.bible === undefined) return null;

  const story =
    Object.keys(notes).length > 0
      ? await patchDirectorStoryEpisodeNotes(userId, storyId, notes)
      : await getDirectorStory(userId, storyId);
  if (!story) return null;

  if (input.bible !== undefined) {
    await db()
      .update(directorProject)
      .set({ seriesBible: input.bible?.trim() || null })
      .where(
        and(
          eq(directorProject.userId, userId),
          eq(directorProject.id, story.projectId),
          isNull(directorProject.deletedAt)
        )
      );
  }
  return story;
}

/** 导入的整剧剧本(agent 的 read_series_script 读面)。 */
export interface DirectorSeriesDoc {
  outline: string | null;
  fullText: string | null;
  /** jsonb 原文(按驱动不同可能是对象也可能是串,消费方各自兜底)。 */
  parsedJson: unknown;
  episodeCount: number | null;
  episodeSeconds: number | null;
}

/**
 * 读一部剧导入的长剧本(S1)。表由剧本导入管线(并行批)的迁移建 ——
 * 本读面**必须**在表不存在时回 null 而不是抛:两个批次同树并行,谁先
 * 上线都不许把 agent 回合打成 500。属主校验靠 JOIN director_project。
 */
export async function getDirectorSeriesDoc(
  userId: string,
  projectId: string
): Promise<DirectorSeriesDoc | null> {
  try {
    const rows = rowsOf<{
      outline: string | null;
      full_text: string | null;
      parsed_json: unknown;
      episode_count: number | null;
      episode_seconds: number | null;
    }>(
      await db().execute(sql`
        SELECT
          d.outline AS outline,
          d.full_text AS full_text,
          d.parsed_json AS parsed_json,
          d.episode_count AS episode_count,
          d.episode_seconds AS episode_seconds
        FROM director_series_doc d
        JOIN director_project p
          ON p.id = d.project_id
          AND p.user_id = ${userId}
          AND p.deleted_at IS NULL
        WHERE d.project_id = ${projectId}
        LIMIT 1
      `)
    );
    const row = rows[0];
    if (!row) return null;
    return {
      outline: row.outline ?? null,
      fullText: row.full_text ?? null,
      parsedJson: row.parsed_json ?? null,
      episodeCount: row.episode_count ?? null,
      episodeSeconds: row.episode_seconds ?? null,
    };
  } catch {
    return null;
  }
}
