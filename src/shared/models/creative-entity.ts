/**
 * 角色 / 世界 / 物件 / 背景 / 风格(`creative_entity`)的读写面。
 *
 * `refs` 在库里是 JSON 数组文本,在契约里是 `string[]` —— 归一化只在本文件
 * 发生,读面从不见到那个字符串。解析不出来回 `[]` 而不是抛:一条脏数据不该
 * 让整个参考面板打不开(那会连别的角色一起看不到)。
 *
 * ## 展示筛选与属主判据是两条谓词,不许合并(0078)
 *
 * **剧还活着的** Director story 生出来的锚点被 `notDirectorAnchorWhere()` 从
 * `listCreativeEntities` / `countCreativeEntities` 里排掉(与 media-asset.ts
 * 的 `notDirectorStoryAssetWhere()` 同构,理由见该函数头注;0107 起「活着」
 * 按剧判 —— origin story 所属 project 下还有任一存活 story 即排),但**按 id 仍然
 * 可达** —— `getCreativeEntity` / `updateCreativeEntity` / `deleteCreativeEntity`
 * 一律不带这条谓词。新读面该不该带,判据只有一句:**这个面是「浏览全库」还是
 * 「按已知 id 取一条」**。前者(角色库总览、entity-picker、character-picker、
 * listWorlds、Cast in Scene、Director @ 面板、quick-start —— 全部走
 * `GET /api/creative-entities`)必须带;后者(详情、PATCH、DELETE、
 * `attachStoryEntity` 的属主校验)一律不带。
 */
import 'server-only';

import { and, desc, eq, isNotNull, isNull, sql, type SQL } from 'drizzle-orm';

import { db } from '@/core/db';
import {
  creativeEntity,
  creativeEntityVersion,
  directorProject,
  directorStory,
  directorStoryEntity,
} from '@/config/db/schema';
import {
  CharacterCreationSource,
  type CharacterCreationSource as CharacterCreationSourceContract,
  type CreativeEntity,
  type CreativeEntityKind,
} from '@/shared/contracts/creative-entities';
import { getUuid } from '@/shared/lib/hash';

import { ShotSpecError } from './creative-entity-versions';
import { getDirectorStory } from './director';
import { getSavedUserVoice, UserVoiceAssetError } from './user-voices';

/** 单用户实体数上限。撞上就拒建 —— 面板是个网格,不是无限列表。 */
export const CREATIVE_ENTITY_MAX = 200;

function parseRefs(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((value): value is string => typeof value === 'string')
      : [];
  } catch {
    return [];
  }
}

function parseCharacterSource(
  raw: unknown
): CharacterCreationSourceContract | null {
  const parsed = CharacterCreationSource.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** view_refs 列(jsonb,任意形状)→ 只认两个已知键的 http(s) URL。 */
function parseViewRefs(
  raw: unknown
): { multi_view?: string; face_id?: string } | null {
  if (!raw || typeof raw !== 'object') return null;
  const out: { multi_view?: string; face_id?: string } = {};
  for (const key of ['multi_view', 'face_id'] as const) {
    const value = (raw as Record<string, unknown>)[key];
    if (typeof value === 'string' && /^https?:\/\//.test(value))
      out[key] = value;
  }
  return out.multi_view || out.face_id ? out : null;
}

interface EntityRow {
  id: string;
  kind: string;
  name: string;
  description: string | null;
  thumbUrl: string | null;
  refs: string;
  viewRefs: unknown | null;
  backgroundStory: string | null;
  voiceId: string | null;
  voiceName: string | null;
  voiceAssetId: string | null;
  librarySaved: boolean;
  characterSource: unknown | null;
  worldStatus: string | null;
  worldPanoR2Key: string | null;
  worldSceneR2Key: string | null;
  worldSceneContentType: string | null;
  worldPanoJobId: string | null;
  worldSceneJobId: string | null;
  createdAt: Date;
}

const ENTITY_COLUMNS = {
  id: creativeEntity.id,
  kind: creativeEntity.kind,
  name: creativeEntity.name,
  description: creativeEntity.description,
  thumbUrl: creativeEntity.thumbUrl,
  refs: creativeEntity.refs,
  viewRefs: creativeEntity.viewRefs,
  backgroundStory: creativeEntity.backgroundStory,
  voiceId: creativeEntity.voiceId,
  voiceName: creativeEntity.voiceName,
  voiceAssetId: creativeEntity.voiceAssetId,
  librarySaved: creativeEntity.librarySaved,
  characterSource: creativeEntity.characterSource,
  worldStatus: creativeEntity.worldStatus,
  worldPanoR2Key: creativeEntity.worldPanoR2Key,
  worldSceneR2Key: creativeEntity.worldSceneR2Key,
  worldSceneContentType: creativeEntity.worldSceneContentType,
  worldPanoJobId: creativeEntity.worldPanoJobId,
  worldSceneJobId: creativeEntity.worldSceneJobId,
  createdAt: creativeEntity.createdAt,
};

function toContract(row: EntityRow): CreativeEntity {
  const refs = parseRefs(row.refs);
  const worldStatus =
    row.worldStatus === 'draft' ||
    row.worldStatus === 'building' ||
    row.worldStatus === 'ready'
      ? row.worldStatus
      : null;
  return {
    id: row.id,
    kind: row.kind as CreativeEntityKind,
    name: row.name,
    description: row.description,
    // 封面缺省回落首张参考图:录入时没选封面的实体在网格里也得有图,
    // 否则整格是空的。回落发生在**读面**,库里那一列仍然是 NULL ——
    // 用户后来换了参考图顺序,封面跟着走,而不是被一次写入钉死。
    thumbUrl: row.thumbUrl ?? refs[0] ?? null,
    refs,
    ...(parseViewRefs(row.viewRefs)
      ? { viewRefs: parseViewRefs(row.viewRefs)! }
      : {}),
    backgroundStory: row.backgroundStory,
    voiceId: row.voiceId,
    voiceName: row.voiceName,
    voiceAssetId: row.voiceAssetId,
    librarySaved: row.librarySaved,
    characterSource: parseCharacterSource(row.characterSource),
    // world 面只在状态列有值时成形;六列缺一律 null 填充(0044 前的旧行)。
    world: worldStatus
      ? {
          status: worldStatus,
          panoR2Key: row.worldPanoR2Key,
          sceneR2Key: row.worldSceneR2Key,
          sceneContentType: row.worldSceneContentType,
          panoJobId: row.worldPanoJobId,
          sceneJobId: row.worldSceneJobId,
        }
      : null,
    createdAt: row.createdAt.getTime(),
  };
}

/**
 * 全局角色库的展示筛选谓词:排掉「在一部**还活着的** Director 片子里生出来的」
 * 实体。与 media-asset.ts 的 `notDirectorStoryAssetWhere()`(#450)同构 ——
 *
 * ## 为什么必须排
 *
 * `createDirectorAnchors()` 一部片子要建 7~15 个锚点(定妆表 / 场地板 /
 * 产品板),它们是**这部片子的施工件**,不是用户攒下来的角色资产。不排的
 * 后果是双份的:`/suite/characters-and-worlds` 被淹掉,而且与 #450 **自相
 * 矛盾** —— 同一张定妆表,角色卡还在,点进 /suite/media 却已经找不到了。
 * 只有 5 个手工建的角色 + 1 个世界,锚点一个都没进来。
 *
 * ## 判据只能是 `origin_story_id`,不能是绑定关系
 *
 * `director_story_entity`(0062)回答的是「这部片子**用了**谁」——用户从
 * 右栏把自己的 lucy 挂进片子也会留下一行。拿它当判据 = 用户自己建的角色一
 * 挂进片子就从库里消失,那是把这批改动做成了数据事故。出身章只在
 * `createDirectorAnchors()` 落库那一刻写,写完再不改。
 *
 * ## 为什么还要 join `director_story`:只排**活着的** story 的锚点
 *
 * 光看「有没有出身章」不够 —— 那样一来,用户在 Director 里删掉一个项目,
 * 这部片子建过的每个角色就从全站每一个浏览面永久消失,只剩详情弹层还打得开。
 * `softDeleteDirectorProject()` 给 project 与其下全部 story 一起置
 * `deleted_at`,之后右栏、resources 面板都进不去 —— 锚点这时**必须落回角色
 * 库**,那也正是这批改动之前它们待的地方,所以这条 join 不是新形态,是不制造
 * 回归。失效方向同样记一笔:没盖章 ⇒ `id = NULL` 恒为 NULL ⇒ 子查询无行 ⇒
 * 实体保留;盖了章但 story 行压根不存在(将来真删)也走同一侧 —— **落回角色
 * 库永远是安全的那一侧,排掉才是不可逆的**。
 *
 * ## 0107 起判据是**剧级**,不是单集级
 *
 * 多集连载(ADR 0008)下一部剧 = 一个 project + 多条 story(每集一条),
 * 锚点跟着剧走(建下一集时绑定行整批复制,见 `createDirectorEpisode`)。
 * 删掉 EP1 留 EP2 时,EP1 生出的锚点**不落回全局库** —— 它还活在 EP2 的
 * 右栏里,落回库就等于把剧的施工件混进用户攒的角色资产(与上面「为什么
 * 必须排」是同一条理由)。所以子查询自连一次:origin story 所属 project 下
 * 还有**任一**存活 story(含 origin story 自己)就继续排;整剧无存活集
 *
 * ## 只接列表面,**绝不接 `getCreativeEntity`**
 *
 * `attachStoryEntity()` 靠 `getCreativeEntity` 验实体属主。给它加上这条谓词,
 * 「把锚点重新绑回 story」会**静默失败**(实体查不到 → 回 false → 右栏说
 * 「绑不上」,而库里那一行好端端地在)。PATCH / DELETE 同理:用户在详情里改
 * 名字、agent 重跑时换封面,走的都是按 id 的路径。这与媒体侧「按 id 仍可达」
 * 是同一条纪律,见本文件头注。
 */
export function notDirectorAnchorWhere(): SQL {
  /* 自连别名(剧级判据见头注):origin story 所属 project 下还有任一存活
     story 就继续排;整剧无存活集才落回。别名用裸 SQL 段,drizzle 的表对象
     只会渲成真表名,渲不出 `os` / `alive`。 */
  return sql`(${creativeEntity.librarySaved} = true OR NOT EXISTS (
    SELECT 1 FROM ${directorStory} AS os
    JOIN ${directorStory} AS alive
      ON alive.project_id = os.project_id
     AND alive.deleted_at IS NULL
    WHERE os.id = ${creativeEntity.originStoryId}
  ))`;
}

/** 列表。`kind` 缺省 = 全部(面板的 `All` 档)。 */
export async function listCreativeEntities(
  userId: string,
  kind?: CreativeEntityKind
): Promise<CreativeEntity[]> {
  const rows = (await db()
    .select(ENTITY_COLUMNS)
    .from(creativeEntity)
    .where(
      and(
        eq(creativeEntity.userId, userId),
        ...(kind ? [eq(creativeEntity.kind, kind)] : []),
        /* Director 锚点不进全局库(见谓词头注)。**必须落在 SQL 的 WHERE 里**
           而不是取回来再 JS 过滤:下面那条硬 limit 200 是在 SQL 里数的,
           JS 后过滤会让上限随片子数量悄悄缩水。 */
        notDirectorAnchorWhere()
      )
    )
    .orderBy(desc(creativeEntity.createdAt))
    .limit(CREATIVE_ENTITY_MAX)) as EntityRow[];

  return rows.map(toContract);
}

/**
 * 某部片子**自己生出来的**实体(锚点),按创建时间倒序。
 *
 * 与 `listStoryEntities`(按 `director_story_entity` 取「这部片子用了谁」)
 * 分工不同:这一条只认出身章。唯一的调用方是 `createDirectorAnchors()` 的
 * 同名认领 —— 它要找的是「**我这部片子上次生的**那个 Coco」,好把新定妆表
 * 更新上去而不是在右栏多堆一张卡。
 *
 * 不能用 `listStoryEntities` 代劳,理由是资金/数据级的:用户可能从右栏把
 * 自己库里的 lucy 挂进这部片子,agent 恰好也要建一个叫 lucy 的角色 ——
 * 按绑定关系命中就会把**用户自己角色的封面**换成 agent 现出的定妆表,参考图
 * 也被前插。那是覆盖用户资产,不可撤销。
 *
 * 也不要求「已绑到 story」:锚点落库后 attach 失败会留下一条孤儿实体,按出身
 * 章仍能认回来并补绑,比再建一条重名的强。
 */
export async function listStoryOriginEntities(
  userId: string,
  storyId: string
): Promise<CreativeEntity[]> {
  const rows = (await db()
    .select(ENTITY_COLUMNS)
    .from(creativeEntity)
    .where(
      and(
        eq(creativeEntity.userId, userId),
        eq(creativeEntity.originStoryId, storyId)
      )
    )
    .orderBy(desc(creativeEntity.createdAt))
    .limit(CREATIVE_ENTITY_MAX)) as EntityRow[];
  return rows.map(toContract);
}

/** Only Director-born anchors from this series; manually imported library assets stay separate. */
export async function listDirectorSeriesOriginEntities(
  userId: string,
  storyId: string
): Promise<CreativeEntity[]> {
  const story = await getDirectorStory(userId, storyId);
  if (!story) return [];
  if (story.episodeNo === null) return listStoryOriginEntities(userId, storyId);
  const rows = (await db()
    .select(ENTITY_COLUMNS)
    .from(creativeEntity)
    .innerJoin(
      directorStory,
      eq(directorStory.id, creativeEntity.originStoryId)
    )
    .where(
      and(
        eq(creativeEntity.userId, userId),
        eq(directorStory.userId, userId),
        eq(directorStory.projectId, story.projectId),
        isNotNull(directorStory.episodeNo)
      )
    )
    .orderBy(desc(creativeEntity.createdAt))
    .limit(CREATIVE_ENTITY_MAX)) as EntityRow[];
  return rows.map(toContract);
}

/** Share a completed series anchor with pre-created episodes using the SAME entity/voice. */
export async function attachDirectorSeriesAnchor(
  userId: string,
  storyId: string,
  entityId: string
): Promise<boolean> {
  const [story, ownedRows] = await Promise.all([
    getDirectorStory(userId, storyId),
    db()
      .select({ originStoryId: creativeEntity.originStoryId })
      .from(creativeEntity)
      .where(
        and(eq(creativeEntity.id, entityId), eq(creativeEntity.userId, userId))
      )
      .limit(1),
  ]);
  const owned = ownedRows[0] as { originStoryId: string | null } | undefined;
  if (!story || !owned?.originStoryId) return false;
  if (story.episodeNo === null) {
    return owned.originStoryId === storyId
      ? attachStoryEntity(userId, storyId, entityId)
      : false;
  }
  const [origin] = await db()
    .select({
      projectId: directorStory.projectId,
      episodeNo: directorStory.episodeNo,
    })
    .from(directorStory)
    .where(
      and(
        eq(directorStory.id, owned.originStoryId),
        eq(directorStory.userId, userId)
      )
    );
  if (
    !origin ||
    origin.projectId !== story.projectId ||
    origin.episodeNo === null
  )
    return false;

  return attachSeriesEntity(userId, story, entityId);
}

/** Import a character into the cast of every existing episode; other entities stay local. */
export async function attachDirectorSeriesCharacter(
  userId: string,
  storyId: string,
  entityId: string
): Promise<boolean> {
  const [story, entity] = await Promise.all([
    getDirectorStory(userId, storyId),
    getCreativeEntity(userId, entityId),
  ]);
  if (!story || !entity) return false;
  if (story.episodeNo === null || entity.kind !== 'character')
    return attachStoryEntity(userId, storyId, entityId);
  return attachSeriesEntity(userId, story, entityId);
}

async function attachSeriesEntity(
  userId: string,
  story: NonNullable<Awaited<ReturnType<typeof getDirectorStory>>>,
  entityId: string
): Promise<boolean> {
  const storyId = story.id;
  return db().transaction(async (tx: any) => {
    // Episode creation takes the same project lock: either the new episode
    // inherits the anchor, or this synchronization sees the committed episode.
    const [project] = await tx
      .select({ id: directorProject.id })
      .from(directorProject)
      .where(
        and(
          eq(directorProject.id, story.projectId),
          eq(directorProject.userId, userId),
          isNull(directorProject.deletedAt)
        )
      )
      .for('update');
    if (!project) return false;
    const [entity] = await tx
      .select({ id: creativeEntity.id })
      .from(creativeEntity)
      .where(
        and(eq(creativeEntity.id, entityId), eq(creativeEntity.userId, userId))
      )
      .for('share');
    if (!entity) return false;
    const episodes = await tx
      .select({ id: directorStory.id })
      .from(directorStory)
      .where(
        and(
          eq(directorStory.projectId, story.projectId),
          eq(directorStory.userId, userId),
          isNotNull(directorStory.episodeNo),
          isNull(directorStory.deletedAt)
        )
      );
    if (!episodes.some((episode: { id: string }) => episode.id === storyId))
      return false;
    await tx
      .insert(directorStoryEntity)
      .values(
        episodes.map((episode: { id: string }) => ({
          id: `dse_${getUuid()}`,
          userId,
          storyId: episode.id,
          entityId,
        }))
      )
      .onConflictDoNothing();
    return true;
  });
}

/** 单条(属主校验在 where 里,别人的 id 与不存在同为 null)。 */
export async function getCreativeEntity(
  userId: string,
  id: string
): Promise<CreativeEntity | null> {
  const rows = (await db()
    .select(ENTITY_COLUMNS)
    .from(creativeEntity)
    .where(and(eq(creativeEntity.userId, userId), eq(creativeEntity.id, id)))
    .limit(1)) as EntityRow[];
  return rows[0] ? toContract(rows[0]) : null;
}

/**
 * 上限闸的计数口。**必须与 `listCreativeEntities` 同口径**(同样排掉活着的
 * Director 片子的锚点):两边口径一分家,用户就会看到「库里只剩 50 张卡,
 * 建第 51 个却说你已经到 200 上限了」—— 比不做隔离更难解释,因为那个 200
 * 里有 150 条是他根本看不见的。
 *
 * 顺带的正效应:锚点不再吃用户配额。一部片子 7~15 个锚点,跑十几部就能把
 * 200 条额度吃光,而用户自己一个角色都没建。
 *
 * ⚠️ 代价要说清:**`CREATIVE_ENTITY_MAX` 从此不再是这张表的行数上限。**
 * 它现在只约束「用户在库里看得见的那些」,锚点行是无界的。今天不痛(一部
 * 片子十来条),但别再拿这个常量当「creative_entity 每用户 ≤200 行」的依据 ——
 * 需要真上限就得给锚点侧另立一个(按 story 或按用户单独计),而不是指望这里。
 * 相邻的一处耦合:`listStoryOriginEntities` 的 `limit(CREATIVE_ENTITY_MAX)`
 * 是同名认领唯一的天花板,一部片子的带章行真超过 200 就会开始出重名卡。
 */
export async function countCreativeEntities(userId: string): Promise<number> {
  const rows = await db()
    .select({ id: creativeEntity.id })
    .from(creativeEntity)
    .where(and(eq(creativeEntity.userId, userId), notDirectorAnchorWhere()))
    .limit(CREATIVE_ENTITY_MAX + 1);
  return rows.length;
}

/** 新建。上限已满回 `null`,路由翻 409。 */
export async function createCreativeEntity(
  userId: string,
  input: {
    kind: CreativeEntityKind;
    name: string;
    description?: string;
    refs: string[];
    viewRefs?: { multi_view?: string; face_id?: string };
    thumbUrl?: string;
    backgroundStory?: string;
    voiceId?: string;
    voiceName?: string;
    voiceAssetId?: string;
    characterSource?: CharacterCreationSourceContract;
    world?: {
      status: 'draft' | 'building' | 'ready';
      panoR2Key?: string;
      sceneR2Key?: string;
      sceneContentType?: string;
      panoJobId?: string;
      sceneJobId?: string;
    };
    /**
     * 出身章(0078):只有 `createDirectorAnchors()` 传,值是那部片子的
     * storyId —— 带章的实体不进全局角色库(见 `notDirectorAnchorWhere()`)。
     * `POST /api/creative-entities` 走 zod 校验后的 `CreativeEntityInput`,
     * 契约里没有这一项,外部**盖不了章**(这是有意的:能自盖章就等于给了
     * 一条把别人的实体从库里藏起来的路)。
     */
    originStoryId?: string;
  },
  creationId?: string
): Promise<CreativeEntity | null> {
  const voiceAsset = input.voiceAssetId
    ? await getSavedUserVoice(userId, input.voiceAssetId)
    : null;
  if (input.voiceAssetId && !voiceAsset) throw new UserVoiceAssetError();
  /*
   * 带出身章的锚点**跳过上限闸**(0078)。既然它不进那个 count(见
   * `countCreativeEntities` 头注),再被 count 的结果拦住就是单向的:一个
   * 已经有 200 个真实角色的用户跑一部片子,7~15 张定妆表全渲染完、钱全花了,
   * 然后每一条都拿到「the image is ready but the character library is full」——
   * 而那 200 条里没有一条是锚点。不计数就不该被计数拦,两边必须是同一句话。
   *
   * 这不等于锚点无限制:一部片子的锚点数由 agent 那一侧的回合与 marker 数管
   * (create_anchors 单次 ≤16),不由用户的库容量管。
   */
  if (
    !input.originStoryId &&
    (await countCreativeEntities(userId)) >= CREATIVE_ENTITY_MAX
  ) {
    return null;
  }

  const id = creationId ?? `ent_${getUuid()}`;
  if (creationId) {
    const existing = await getCreativeEntity(userId, creationId);
    if (existing) return existing;
  }
  const [row] = (await db()
    .insert(creativeEntity)
    .values({
      id,
      userId,
      kind: input.kind,
      name: input.name.trim(),
      description: input.description?.trim() || null,
      thumbUrl: input.thumbUrl ?? null,
      refs: JSON.stringify(input.refs),
      viewRefs: input.viewRefs ?? null,
      backgroundStory: input.backgroundStory?.trim() || null,
      voiceId: voiceAsset?.providerVoiceId ?? input.voiceId ?? null,
      voiceName: voiceAsset?.name ?? input.voiceName ?? null,
      voiceAssetId: voiceAsset?.id ?? null,
      librarySaved: !input.originStoryId,
      characterSource: input.characterSource ?? null,
      worldStatus: input.world?.status ?? null,
      worldPanoR2Key: input.world?.panoR2Key ?? null,
      worldSceneR2Key: input.world?.sceneR2Key ?? null,
      worldSceneContentType: input.world?.sceneContentType ?? null,
      worldPanoJobId: input.world?.panoJobId ?? null,
      worldSceneJobId: input.world?.sceneJobId ?? null,
      originStoryId: input.originStoryId ?? null,
    })
    .onConflictDoNothing()
    .returning(ENTITY_COLUMNS)) as EntityRow[];

  return row ? toContract(row) : getCreativeEntity(userId, id);
}

/**
 * 局部更新。PATCH 语义:`undefined` 不动,`null` 清空。
 * 属于别人的 id 更新不到任何行,回 `null`(路由翻 404)。
 */
/** Attach newly prepared owned references without replacing a character's existing library or cover. */
export async function appendCreativeEntityReferences(
  userId: string,
  id: string,
  urls: string[]
): Promise<boolean> {
  return db().transaction(async (tx: any) => {
    const [entity] = await tx
      .select({ refs: creativeEntity.refs })
      .from(creativeEntity)
      .where(and(eq(creativeEntity.id, id), eq(creativeEntity.userId, userId)))
      .for('update');
    if (!entity) return false;
    const refs = [...new Set([...parseRefs(entity.refs), ...urls])];
    await tx
      .update(creativeEntity)
      .set({ refs: JSON.stringify(refs) })
      .where(and(eq(creativeEntity.id, id), eq(creativeEntity.userId, userId)));
    return true;
  });
}

export async function updateCreativeEntity(
  userId: string,
  id: string,
  patch: {
    name?: string;
    description?: string | null;
    refs?: string[];
    /** 整体替换视图标记;null 清空。 */
    viewRefs?: { multi_view?: string; face_id?: string } | null;
    thumbUrl?: string | null;
    backgroundStory?: string | null;
    voiceId?: string | null;
    voiceName?: string | null;
    voiceAssetId?: string | null;
    saveToLibrary?: true;
    world?: {
      status?: 'draft' | 'building' | 'ready';
      panoR2Key?: string;
      sceneR2Key?: string;
      sceneContentType?: string;
      panoJobId?: string;
      sceneJobId?: string;
    };
  }
): Promise<CreativeEntity | null> {
  const values: Record<string, unknown> = {};
  if (patch.name !== undefined) values.name = patch.name.trim();
  if (patch.description !== undefined)
    values.description = patch.description?.trim() || null;
  if (patch.refs !== undefined) values.refs = JSON.stringify(patch.refs);
  if (patch.viewRefs !== undefined) values.viewRefs = patch.viewRefs;
  if (patch.thumbUrl !== undefined) values.thumbUrl = patch.thumbUrl;
  if (patch.backgroundStory !== undefined)
    values.backgroundStory = patch.backgroundStory?.trim() || null;
  if (patch.voiceId !== undefined) values.voiceId = patch.voiceId;
  if (patch.voiceName !== undefined) values.voiceName = patch.voiceName;
  if (patch.voiceAssetId !== undefined) {
    if (patch.voiceAssetId) {
      const voice = await getSavedUserVoice(userId, patch.voiceAssetId);
      if (!voice) throw new UserVoiceAssetError();
      values.voiceAssetId = voice.id;
      values.voiceId = voice.providerVoiceId;
      values.voiceName = voice.name;
    } else {
      values.voiceAssetId = null;
      // Clearing the asset alone must also clear its provider snapshot.
      if (patch.voiceId === undefined) {
        values.voiceId = null;
        values.voiceName = null;
      }
    }
  } else if (patch.voiceId !== undefined) {
    values.voiceAssetId = null;
  }
  if (patch.saveToLibrary) {
    const existing = await getCreativeEntity(userId, id);
    if (!existing) return null;
    if (
      !existing.librarySaved &&
      (await countCreativeEntities(userId)) >= CREATIVE_ENTITY_MAX
    )
      return null;
    values.librarySaved = true;
  }
  if (patch.world !== undefined) {
    // world 面出现的键才改 —— PATCH 语义在嵌套一层里保持不变。
    if (patch.world.status !== undefined)
      values.worldStatus = patch.world.status;
    if (patch.world.panoR2Key !== undefined)
      values.worldPanoR2Key = patch.world.panoR2Key;
    if (patch.world.sceneR2Key !== undefined)
      values.worldSceneR2Key = patch.world.sceneR2Key;
    if (patch.world.sceneContentType !== undefined)
      values.worldSceneContentType = patch.world.sceneContentType;
    if (patch.world.panoJobId !== undefined)
      values.worldPanoJobId = patch.world.panoJobId;
    if (patch.world.sceneJobId !== undefined)
      values.worldSceneJobId = patch.world.sceneJobId;
  }
  if (Object.keys(values).length === 0) {
    const [row] = (await db()
      .select(ENTITY_COLUMNS)
      .from(creativeEntity)
      .where(and(eq(creativeEntity.userId, userId), eq(creativeEntity.id, id)))
      .limit(1)) as EntityRow[];
    return row ? toContract(row) : null;
  }

  const [row] = (await db()
    .update(creativeEntity)
    .set(values)
    .where(and(eq(creativeEntity.userId, userId), eq(creativeEntity.id, id)))
    .returning(ENTITY_COLUMNS)) as EntityRow[];

  return row ? toContract(row) : null;
}

/**
 * 删除。删掉不属于自己的什么也不会发生(rowCount 不承担语义,同 0015 纪律)。
 *
 * 记一笔 0078 之后**不必再单独处理**的一件事:`director_story_entity` 到
 * `creative_entity` 的外键带 `onDelete('cascade')`(schema 里
 * `fk_director_story_entity_entity`),所以硬删一条实体会顺手把它从**所有**
 * 片子的右栏里摘掉 —— 用户在角色库里点一下删除,某部片子的锚点就没了,而
 * 那部片子里已经出好的镜头还挂着它。
 *
 * 隔离之后这条路走不通了:带出身章的锚点在角色库里**根本渲染不出来**
 * (`listCreativeEntities` 排掉了),用户点不到那颗删除按钮。story 软删后
 * 锚点落回库、这时用户确实能删它 —— 但那部片子本来就已经进了回收站,级联
 * 摘绑是正确行为,不是事故。所以不改外键、不加软删列:让读面的隔离把入口
 * 收掉,比在写面上再叠一层判据少一处会漂的真相。
 */
export async function deleteCreativeEntity(
  userId: string,
  id: string
): Promise<void> {
  const [version] = await db()
    .select({ id: creativeEntityVersion.id })
    .from(creativeEntityVersion)
    .where(
      and(
        eq(creativeEntityVersion.entityId, id),
        eq(creativeEntityVersion.userId, userId)
      )
    )
    .limit(1);
  if (version)
    throw new ShotSpecError(
      'This asset has saved production versions. Keep it to preserve shot references and history.',
      'conflict'
    );
  await db()
    .delete(creativeEntity)
    .where(and(eq(creativeEntity.userId, userId), eq(creativeEntity.id, id)));
}

/* ------------------------------------------------------------------ */
/* Director story ↔ entity 绑定(0062):编辑器右栏 Characters & World。 */
/* 实体是用户级全局资产,绑定关系单独一张连接表(见迁移头注)。          */
/* ------------------------------------------------------------------ */

/** 某个故事绑定的实体,按加入时间升序(右栏分组内的展示顺序)。 */
export async function listStoryEntities(
  userId: string,
  storyId: string
): Promise<CreativeEntity[] | null> {
  /* 软删/别人的 story 与不存在同为 null(兄弟路由一致的约定)。 */
  const story = await getDirectorStory(userId, storyId);
  if (!story) return null;
  const rows = (await db()
    .select(ENTITY_COLUMNS)
    .from(directorStoryEntity)
    .innerJoin(
      creativeEntity,
      eq(directorStoryEntity.entityId, creativeEntity.id)
    )
    .where(
      and(
        eq(directorStoryEntity.storyId, storyId),
        eq(directorStoryEntity.userId, userId)
      )
    )
    .orderBy(directorStoryEntity.createdAt)
    .limit(CREATIVE_ENTITY_MAX)) as EntityRow[];
  return rows.map(toContract);
}

/**
 * 绑定一个实体到故事。幂等靠唯一索引 `uq_director_story_entity`
 * (0056 同款哲学:不先查后插,让约束背书)。
 * 返回 false = story 不属于此人 / 实体不存在(外键拒)。
 */
export async function attachStoryEntity(
  userId: string,
  storyId: string,
  entityId: string
): Promise<boolean> {
  /*
   * 实体属主要单独验:外键只保证实体存在,不保证是**这个人**的。
   *
   * 这里走的是 `getCreativeEntity`(按 id 取一条),**不带**
   * `notDirectorAnchorWhere()` —— 带上就等于「锚点绑不回自己的 story」:
   * `createDirectorAnchors` 建完锚点立刻调本函数,而锚点此刻恰好带着一个
   * 活着的 story 的出身章,列表谓词一定把它排掉,于是每一次绑定都静默失败,
   * 右栏空着、模型收到「attach 失败」。见本文件头注那条纪律。
   */
  const owned = await getCreativeEntity(userId, entityId);
  if (!owned) return false;
  /*
   * story 归属与「没被软删」由模型层显式验(与兄弟路由 clips/board 一致)。
   * 交给复合外键兜是不够的:外键只看行在不在,软删的 story 照样过 ——
   * 而在别的读面里它等于不存在(对抗审查实锤)。
   */
  const story = await getDirectorStory(userId, storyId);
  if (!story) return false;
  try {
    await db()
      .insert(directorStoryEntity)
      .values({
        id: `dse_${getUuid()}`,
        userId,
        storyId,
        entityId,
      })
      .onConflictDoNothing();
    return true;
  } catch (err) {
    /*
     * 到这儿只剩真故障(连接抖动、超时…):属主与存在性上面已经验过。
     * 裸 catch 会把它翻成「not found」还不留日志 —— 排障时看不见
     * (审查实锤:#363 那类冷启抖动会被伪装成参数错)。
     */
    console.error('[attachStoryEntity] insert failed', err);
    throw err;
  }
}

/**
 * 解绑(幂等:本来就没绑也回 true)。
 *
 * ## 解绑同时**清掉出身章** —— 否则会造出谁都够不着的孤儿(0078)
 *
 * 出身章的语义是「它属于这部片子」,而解绑正是用户在说「它不再属于这部
 * 片子」。章不跟着清的话,这条实体会同时掉出两边:全局角色库按
 * `notDirectorAnchorWhere()` 排它(章还在、story 还活着),故事右栏按
 * `director_story_entity` 也不列它(绑定没了)—— 用户点不到、删不掉,连
 * 想重新挂回来都不行(⊕ 那个 `EntityPickerDialog` 读的就是被排掉的那条
 * 全局读面)。清章之后它落回角色库,与「story 软删则落回」是同一条取舍:
 * **落回库永远是安全的那一侧,排掉才是不可逆的。**
 *
 * 清章的代价只有一条,可接受:再让 agent 重跑一次 create_anchors,同名认领
 * (`listStoryOriginEntities`)找不到这条没章的行,会新建一条带章的。加性、
 * 不花钱(图按 job 认领),而被摘出去的那条仍在用户库里可见可删。
 *
 * `origin_story_id = storyId` 这个条件不能省:用户手动挂进来的实体(章为
 * NULL)与「在别的片子里生的、被挂到这部片子」的实体都不该被这一步动到。
 */
export async function detachStoryEntity(
  userId: string,
  storyId: string,
  entityId: string
): Promise<boolean> {
  await db()
    .delete(directorStoryEntity)
    .where(
      and(
        eq(directorStoryEntity.userId, userId),
        eq(directorStoryEntity.storyId, storyId),
        eq(directorStoryEntity.entityId, entityId)
      )
    );
  await db()
    .update(creativeEntity)
    .set({ originStoryId: null })
    .where(
      and(
        eq(creativeEntity.id, entityId),
        eq(creativeEntity.userId, userId),
        eq(creativeEntity.originStoryId, storyId)
      )
    );
  return true;
}
