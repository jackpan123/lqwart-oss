/**
 * Director 编辑器故事板读写面(P2):scene / shot / shot_version。
 *
 * 纪律沿 director.ts:属主校验全部在 where 里(别人的 id 与不存在同为
 * null);软删 = deleted_at 置时,读面恒带 isNull(deletedAt)。
 *
 * 排序:sort_order 是 fractional-indexing 键(ASCII 字节序,DB 列
 * COLLATE "C"),插入/移动只写一行,永不重排整段。锚点语义统一为
 * 「beforeXId = 新位置在该项之前 / afterXId = 新位置在该项之后」,
 * 两者都缺省即追加末尾。
 */
import 'server-only';

import { and, asc, desc, eq, gt, inArray, isNull, or, sql } from 'drizzle-orm';
import { generateKeyBetween } from 'fractional-indexing';

import { db } from '@/core/db';
import {
  canonicalModel,
  directorClip,
  directorScene,
  directorShot,
  directorShotVersion,
  directorStory,
  job,
  mediaAsset,
} from '@/config/db/schema';
import { assetUrl } from '@/shared/blocks/image-suite/asset-url';
import {
  directorTrackId,
  type DirectorBoard,
  type DirectorReconcileResult,
  type DirectorResourceMetadata,
  type DirectorScene,
  type DirectorSceneCreateInput,
  type DirectorScenePatchInput,
  type DirectorShot,
  type DirectorShotCreateInput,
  type DirectorShotPatchInput,
  type DirectorShotVersion,
  type DirectorVersionCreateInput,
} from '@/shared/contracts/director';
import { parseDirectorScenePlan } from '@/shared/contracts/director-scene-plan';
import { directorShotOfJobInput } from '@/shared/lib/director-shot-input';
import { getUuid } from '@/shared/lib/hash';

import { getDirectorStory } from './director';
import {
  activateDirectorResult,
  prepareDirectorResultActivation,
} from './director-version-activation';

export const DIRECTOR_SCENE_MAX = 50;
export const DIRECTOR_SHOT_MAX = 200;

interface SceneRow {
  id: string;
  sortOrder: string;
  description: string;
  productionPlan?: unknown;
}

interface ShotRow {
  id: string;
  sceneId: string;
  sortOrder: string;
  title: string | null;
  activeVersionId: string | null;
  currentSpecRevisionId?: string | null;
  colorLabel?: DirectorShot['colorLabel'];
}

interface VersionRow {
  id: string;
  shotId: string;
  type: string;
  source: string;
  resourceUrl: string;
  resourceThumbnailUrl: string | null;
  resourceMetadata: unknown;
  createdAt: Date;
  shotSpecRevisionId?: string | null;
}

const notDeleted = {
  scene: isNull(directorScene.deletedAt),
  shot: isNull(directorShot.deletedAt),
  version: isNull(directorShotVersion.deletedAt),
};

/**
 * ASCII 字节序比较——与 fractional-indexing 的键序、COLLATE "C" 一致。
 * id 决胜:并发写可能造出相等键(见 safeKeyBetween),没有次级键时
 * 相等键的顺序会在每次加载间翻转。
 */
export function byOrder<T extends { sortOrder: string; id: string }>(
  a: T,
  b: T
): number {
  if (a.sortOrder !== b.sortOrder) return a.sortOrder < b.sortOrder ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * generateKeyBetween 的不抛错包装:并发「读快照-算键-写入」可造出相等的
 * 兄弟键(无 (parent, sort_order) 唯一约束,单用户编辑器不值得为此上锁),
 * 之后以这对行为锚点插入会走到 generateKeyBetween(a, a) —— 库对 a >= b
 * 直接 throw。这里降级为「追加到全列表末尾」:插入位不完美但绝不 500,
 * 用户下一次拖拽即自愈(拖拽在相异邻居间取中位,键就分开了)。
 */
export function safeKeyBetween(
  a: string | null,
  b: string | null,
  siblings: { sortOrder: string }[]
): string {
  try {
    return generateKeyBetween(a, b);
  } catch {
    const max = siblings.reduce<string | null>(
      (acc, s) => (acc === null || s.sortOrder > acc ? s.sortOrder : acc),
      null
    );
    return generateKeyBetween(max, null);
  }
}

function versionToContract(row: VersionRow): DirectorShotVersion {
  return {
    id: row.id,
    shotId: row.shotId,
    type: row.type === 'image' ? 'image' : 'video',
    source: row.source === 'generated' ? 'generated' : 'uploaded',
    resourceUrl: row.resourceUrl,
    resourceThumbnailUrl: row.resourceThumbnailUrl,
    resourceMetadata: (row.resourceMetadata ??
      null) as DirectorResourceMetadata | null,
    createdAt: row.createdAt.getTime(),
    shotSpecRevisionId: row.shotSpecRevisionId ?? null,
  };
}

/* ------------------------------------------------------------------ */
/* 读面                                                                */
/* ------------------------------------------------------------------ */

export async function getDirectorBoard(
  userId: string,
  storyId: string
): Promise<DirectorBoard | null> {
  const story = await getDirectorStory(userId, storyId);
  if (!story) return null;

  const [sceneRows, shotRows] = await Promise.all([
    db()
      .select({
        id: directorScene.id,
        sortOrder: directorScene.sortOrder,
        description: directorScene.description,
        productionPlan: directorScene.productionPlan,
      })
      .from(directorScene)
      .where(
        and(
          eq(directorScene.storyId, storyId),
          eq(directorScene.userId, userId),
          notDeleted.scene
        )
      )
      .orderBy(asc(directorScene.sortOrder)) as Promise<SceneRow[]>,
    db()
      .select({
        id: directorShot.id,
        sceneId: directorShot.sceneId,
        sortOrder: directorShot.sortOrder,
        title: directorShot.title,
        colorLabel: directorShot.colorLabel,
        activeVersionId: directorShot.activeVersionId,
        currentSpecRevisionId: directorShot.currentSpecRevisionId,
      })
      .from(directorShot)
      .where(
        and(
          eq(directorShot.storyId, storyId),
          eq(directorShot.userId, userId),
          notDeleted.shot
        )
      ) as Promise<ShotRow[]>,
  ]);

  const shotIds = shotRows.map((s) => s.id);
  const versionRows: VersionRow[] = shotIds.length
    ? await db()
        .select({
          id: directorShotVersion.id,
          shotId: directorShotVersion.shotId,
          type: directorShotVersion.type,
          source: directorShotVersion.source,
          resourceUrl: directorShotVersion.resourceUrl,
          resourceThumbnailUrl: directorShotVersion.resourceThumbnailUrl,
          resourceMetadata: directorShotVersion.resourceMetadata,
          shotSpecRevisionId: directorShotVersion.shotSpecRevisionId,
          createdAt: directorShotVersion.createdAt,
        })
        .from(directorShotVersion)
        .where(
          and(
            inArray(directorShotVersion.shotId, shotIds),
            eq(directorShotVersion.userId, userId),
            notDeleted.version
          )
        )
        .orderBy(asc(directorShotVersion.createdAt))
    : [];

  const versionsByShot = new Map<string, DirectorShotVersion[]>();
  for (const row of versionRows) {
    const list = versionsByShot.get(row.shotId) ?? [];
    list.push(versionToContract(row));
    versionsByShot.set(row.shotId, list);
  }

  const shotsByScene = new Map<string, DirectorShot[]>();
  for (const row of [...shotRows].sort(byOrder)) {
    const list = shotsByScene.get(row.sceneId) ?? [];
    list.push({
      id: row.id,
      sceneId: row.sceneId,
      order: row.sortOrder,
      title: row.title ?? null,
      colorLabel: row.colorLabel ?? null,
      activeVersionId: row.activeVersionId,
      currentSpecRevisionId: row.currentSpecRevisionId ?? null,
      versions: versionsByShot.get(row.id) ?? [],
    });
    shotsByScene.set(row.sceneId, list);
  }

  const scenes: DirectorScene[] = [...sceneRows].sort(byOrder).map((row) => ({
    id: row.id,
    order: row.sortOrder,
    description: row.description,
    productionPlan: parseDirectorScenePlan(row.productionPlan),
    shots: shotsByScene.get(row.id) ?? [],
  }));

  return { story, scenes };
}

/* ------------------------------------------------------------------ */
/* 排序锚点解析                                                        */
/* ------------------------------------------------------------------ */

/**
 * 由锚点(before/after 项的 sortOrder 列表)算新键。
 * rows 必须是同一父容器下按序的兄弟项。
 */
function keyForPlacement(
  siblings: { id: string; sortOrder: string }[],
  opts: { beforeId?: string | null; afterId?: string | null }
): string | null {
  const ordered = [...siblings].sort(byOrder);
  if (opts.beforeId) {
    const idx = ordered.findIndex((s) => s.id === opts.beforeId);
    if (idx === -1) return null;
    const prev = idx > 0 ? ordered[idx - 1].sortOrder : null;
    return safeKeyBetween(prev, ordered[idx].sortOrder, ordered);
  }
  if (opts.afterId) {
    const idx = ordered.findIndex((s) => s.id === opts.afterId);
    if (idx === -1) return null;
    const next = idx < ordered.length - 1 ? ordered[idx + 1].sortOrder : null;
    return safeKeyBetween(ordered[idx].sortOrder, next, ordered);
  }
  const last = ordered.length ? ordered[ordered.length - 1].sortOrder : null;
  return safeKeyBetween(last, null, ordered);
}

async function sceneSiblings(userId: string, storyId: string) {
  return (await db()
    .select({ id: directorScene.id, sortOrder: directorScene.sortOrder })
    .from(directorScene)
    .where(
      and(
        eq(directorScene.storyId, storyId),
        eq(directorScene.userId, userId),
        notDeleted.scene
      )
    )) as { id: string; sortOrder: string }[];
}

async function shotSiblings(userId: string, sceneId: string) {
  return (await db()
    .select({ id: directorShot.id, sortOrder: directorShot.sortOrder })
    .from(directorShot)
    .where(
      and(
        eq(directorShot.sceneId, sceneId),
        eq(directorShot.userId, userId),
        notDeleted.shot
      )
    )) as { id: string; sortOrder: string }[];
}

/* ------------------------------------------------------------------ */
/* scene 写面                                                          */
/* ------------------------------------------------------------------ */

export async function createDirectorScene(
  userId: string,
  storyId: string,
  input: DirectorSceneCreateInput
): Promise<{ sceneId: string; shotId: string | null } | null> {
  const story = await getDirectorStory(userId, storyId);
  if (!story) return null;

  const siblings = await sceneSiblings(userId, storyId);
  if (siblings.length >= DIRECTOR_SCENE_MAX) return null;
  const sortOrder = keyForPlacement(siblings, {
    afterId: input.afterSceneId ?? null,
  });
  if (!sortOrder) return null;

  const sceneId = `dsc_${getUuid()}`;
  const shotId = input.withShot === false ? null : `dsh_${getUuid()}`;
  await db().transaction(async (tx: any) => {
    await tx.insert(directorScene).values({
      id: sceneId,
      userId,
      storyId,
      sortOrder,
      description: input.description?.trim() ?? '',
    });
    if (shotId) {
      await tx.insert(directorShot).values({
        id: shotId,
        userId,
        storyId,
        sceneId,
        sortOrder: generateKeyBetween(null, null),
      });
    }
  });
  return { sceneId, shotId };
}

export async function patchDirectorScene(
  userId: string,
  sceneId: string,
  input: DirectorScenePatchInput
): Promise<boolean> {
  const [scene] = (await db()
    .select({
      id: directorScene.id,
      storyId: directorScene.storyId,
    })
    .from(directorScene)
    .where(
      and(
        eq(directorScene.id, sceneId),
        eq(directorScene.userId, userId),
        notDeleted.scene
      )
    )
    .limit(1)) as { id: string; storyId: string }[];
  if (!scene) return false;

  const patch: Record<string, unknown> = {};
  if (input.description !== undefined) patch.description = input.description;
  if (input.beforeSceneId !== undefined || input.afterSceneId !== undefined) {
    const siblings = (await sceneSiblings(userId, scene.storyId)).filter(
      (s) => s.id !== sceneId
    );
    const key = keyForPlacement(siblings, {
      beforeId: input.beforeSceneId ?? null,
      afterId: input.afterSceneId ?? null,
    });
    if (!key) return false;
    patch.sortOrder = key;
  }
  if (Object.keys(patch).length === 0) return false;

  await db()
    .update(directorScene)
    .set(patch)
    .where(
      and(eq(directorScene.id, sceneId), eq(directorScene.userId, userId))
    );
  return true;
}

/** 软删场景;其下镜头一并软删(读面全部靠 deleted_at 过滤)。 */
export async function softDeleteDirectorScene(
  userId: string,
  sceneId: string
): Promise<boolean> {
  const now = new Date();
  const result = await db().transaction(async (tx: any) => {
    const updated = await tx
      .update(directorScene)
      .set({ deletedAt: now })
      .where(
        and(
          eq(directorScene.id, sceneId),
          eq(directorScene.userId, userId),
          notDeleted.scene
        )
      )
      .returning({ id: directorScene.id });
    if (updated.length === 0) return false;
    await tx
      .update(directorShot)
      .set({ deletedAt: now })
      .where(
        and(
          eq(directorShot.sceneId, sceneId),
          eq(directorShot.userId, userId),
          notDeleted.shot
        )
      );
    return true;
  });
  return result;
}

/* ------------------------------------------------------------------ */
/* shot 写面                                                           */
/* ------------------------------------------------------------------ */

async function getShotRow(userId: string, shotId: string) {
  const [shot] = (await db()
    .select({
      id: directorShot.id,
      storyId: directorShot.storyId,
      sceneId: directorShot.sceneId,
      sortOrder: directorShot.sortOrder,
      title: directorShot.title,
      colorLabel: directorShot.colorLabel,
      activeVersionId: directorShot.activeVersionId,
    })
    .from(directorShot)
    .where(
      and(
        eq(directorShot.id, shotId),
        eq(directorShot.userId, userId),
        notDeleted.shot
      )
    )
    .limit(1)) as (ShotRow & { storyId: string })[];
  return shot ?? null;
}

export async function createDirectorShot(
  userId: string,
  sceneId: string,
  input: DirectorShotCreateInput
): Promise<string | null> {
  const [scene] = (await db()
    .select({ id: directorScene.id, storyId: directorScene.storyId })
    .from(directorScene)
    .where(
      and(
        eq(directorScene.id, sceneId),
        eq(directorScene.userId, userId),
        notDeleted.scene
      )
    )
    .limit(1)) as { id: string; storyId: string }[];
  if (!scene) return null;

  const siblings = await shotSiblings(userId, sceneId);
  if (siblings.length >= DIRECTOR_SHOT_MAX) return null;
  const sortOrder = keyForPlacement(siblings, {
    beforeId: input.beforeShotId ?? null,
    afterId: input.afterShotId ?? null,
  });
  if (!sortOrder) return null;

  const shotId = `dsh_${getUuid()}`;
  await db().insert(directorShot).values({
    id: shotId,
    userId,
    storyId: scene.storyId,
    sceneId,
    sortOrder,
  });
  return shotId;
}

export async function patchDirectorShot(
  userId: string,
  shotId: string,
  input: DirectorShotPatchInput
): Promise<boolean> {
  const shot = await getShotRow(userId, shotId);
  if (!shot) return false;

  const patch: Record<string, unknown> = {};

  /* Rename(0063):空串 = 清掉自定义名回到 SCENE.SHOT 自动编号。 */
  if (input.colorLabel !== undefined) patch.colorLabel = input.colorLabel;
  if (input.title !== undefined) {
    patch.title = input.title === '' ? null : input.title;
  }

  if (input.activeVersionId !== undefined) {
    const [version] = (await db()
      .select({ id: directorShotVersion.id })
      .from(directorShotVersion)
      .where(
        and(
          eq(directorShotVersion.id, input.activeVersionId),
          eq(directorShotVersion.shotId, shotId),
          eq(directorShotVersion.userId, userId),
          notDeleted.version
        )
      )
      .limit(1)) as { id: string }[];
    if (!version) return false;
    patch.activeVersionId = version.id;
  }

  const moving =
    input.sceneId !== undefined ||
    input.beforeShotId !== undefined ||
    input.afterShotId !== undefined;
  if (moving) {
    const targetSceneId = input.sceneId ?? shot.sceneId;
    if (input.sceneId !== undefined && input.sceneId !== shot.sceneId) {
      const [target] = (await db()
        .select({ id: directorScene.id, storyId: directorScene.storyId })
        .from(directorScene)
        .where(
          and(
            eq(directorScene.id, input.sceneId),
            eq(directorScene.userId, userId),
            // Move to Scene 只在同一 story 内(跨 story 无入口)。
            eq(directorScene.storyId, shot.storyId),
            notDeleted.scene
          )
        )
        .limit(1)) as { id: string }[];
      if (!target) return false;
      patch.sceneId = input.sceneId;
    }
    const siblings = (await shotSiblings(userId, targetSceneId)).filter(
      (s) => s.id !== shotId
    );
    const key = keyForPlacement(siblings, {
      beforeId: input.beforeShotId ?? null,
      afterId: input.afterShotId ?? null,
    });
    if (!key) return false;
    patch.sortOrder = key;
  }

  if (Object.keys(patch).length === 0) return false;
  await db()
    .update(directorShot)
    .set(patch)
    .where(and(eq(directorShot.id, shotId), eq(directorShot.userId, userId)));
  return true;
}

/** Duplicate:新镜头插在源镜头之后,版本行整套复制,活动指针同步换新。 */
export async function duplicateDirectorShot(
  userId: string,
  shotId: string,
  sourceVersionId?: string
): Promise<string | null> {
  const shot = await getShotRow(userId, shotId);
  if (!shot) return null;

  const siblings = await shotSiblings(userId, shot.sceneId);
  if (siblings.length >= DIRECTOR_SHOT_MAX) return null;
  const sortOrder = keyForPlacement(siblings, { afterId: shotId });
  if (!sortOrder) return null;

  const versions = (await db()
    .select()
    .from(directorShotVersion)
    .where(
      and(
        eq(directorShotVersion.shotId, shotId),
        eq(directorShotVersion.userId, userId),
        notDeleted.version
      )
    )
    // 按源时序取,createdAt 原样带进副本 —— 副本行若吃事务级 DEFAULT
    // now() 会全员同戳,「按 createdAt 排/回退到最新」在副本上变成随机。
    .orderBy(asc(directorShotVersion.createdAt))) as (VersionRow & {
    storyId: string;
    jobId: string | null;
  })[];

  const newShotId = `dsh_${getUuid()}`;
  // Choose the source version without temporarily changing the original shot.
  // The selected version must be live and belong to this owned source shot.
  if (sourceVersionId && !versions.some((v) => v.id === sourceVersionId))
    return null;
  const activeVersionId = sourceVersionId ?? shot.activeVersionId;
  const idMap = new Map<string, string>();
  for (const v of versions) idMap.set(v.id, `dsv_${getUuid()}`);

  await db().transaction(async (tx: any) => {
    await tx.insert(directorShot).values({
      id: newShotId,
      userId,
      storyId: shot.storyId,
      sceneId: shot.sceneId,
      sortOrder,
      title: shot.title,
      colorLabel: shot.colorLabel,
      activeVersionId: activeVersionId
        ? (idMap.get(activeVersionId) ?? null)
        : null,
    });
    if (versions.length) {
      await tx.insert(directorShotVersion).values(
        versions.map((v) => ({
          id: idMap.get(v.id)!,
          userId,
          storyId: shot.storyId,
          shotId: newShotId,
          type: v.type,
          source: v.source,
          resourceUrl: v.resourceUrl,
          resourceThumbnailUrl: v.resourceThumbnailUrl,
          resourceMetadata: v.resourceMetadata,
          /*
           * jobId 不带进副本:job_id 上有部分唯一索引(0056,
           * WHERE job_id IS NOT NULL),副本再挂同一个 job 会直接撞约束
           * —— 复制任何含 generated 版本的镜头都会 500。副本也确实不是
           * 那次任务的产物,reconcile 认 job_id 找原件即可。
           */
          createdAt: v.createdAt,
        }))
      );
    }
  });
  return newShotId;
}

/**
 * Copy scene(控制台批①):整场复制 —— 新场景插在源场景之后,场内镜头
 * 连同版本行整套复制,活动指针指到各自的副本。
 *
 * 与 duplicateDirectorShot 同纪律:createdAt 原样带进副本(吃事务级
 * DEFAULT now() 会让「按 createdAt 回退到最新版本」在副本上变随机);
 * jobId 不带 —— 生成版本的 job_id 有唯一索引(0056),副本再挂同一个
 * job 会直接撞约束,而副本本来也不是那次任务的产物。
 */
export async function duplicateDirectorScene(
  userId: string,
  sceneId: string
): Promise<string | null> {
  const [scene] = (await db()
    .select({
      id: directorScene.id,
      storyId: directorScene.storyId,
      sortOrder: directorScene.sortOrder,
      description: directorScene.description,
    })
    .from(directorScene)
    .where(
      and(
        eq(directorScene.id, sceneId),
        eq(directorScene.userId, userId),
        notDeleted.scene
      )
    )
    .limit(1)) as (SceneRow & { storyId: string })[];
  if (!scene) return null;

  const sceneSibs = await sceneSiblings(userId, scene.storyId);
  if (sceneSibs.length >= DIRECTOR_SCENE_MAX) return null;
  const sortOrder = keyForPlacement(sceneSibs, { afterId: sceneId });
  if (!sortOrder) return null;

  const shots = (await db()
    .select({
      id: directorShot.id,
      sceneId: directorShot.sceneId,
      sortOrder: directorShot.sortOrder,
      title: directorShot.title,
      colorLabel: directorShot.colorLabel,
      activeVersionId: directorShot.activeVersionId,
    })
    .from(directorShot)
    .where(
      and(
        eq(directorShot.sceneId, sceneId),
        eq(directorShot.userId, userId),
        notDeleted.shot
      )
    )) as ShotRow[];

  const versions = shots.length
    ? ((await db()
        .select()
        .from(directorShotVersion)
        .where(
          and(
            inArray(
              directorShotVersion.shotId,
              shots.map((s) => s.id)
            ),
            eq(directorShotVersion.userId, userId),
            notDeleted.version
          )
        )
        .orderBy(asc(directorShotVersion.createdAt))) as (VersionRow & {
        storyId: string;
      })[])
    : [];

  const newSceneId = `dsc_${getUuid()}`;
  const shotIdMap = new Map<string, string>();
  for (const s of shots) shotIdMap.set(s.id, `dsh_${getUuid()}`);
  const versionIdMap = new Map<string, string>();
  for (const v of versions) versionIdMap.set(v.id, `dsv_${getUuid()}`);

  await db().transaction(async (tx: any) => {
    await tx.insert(directorScene).values({
      id: newSceneId,
      userId,
      storyId: scene.storyId,
      sortOrder,
      description: scene.description,
    });
    if (shots.length) {
      await tx.insert(directorShot).values(
        shots.map((s) => ({
          id: shotIdMap.get(s.id)!,
          userId,
          storyId: scene.storyId,
          sceneId: newSceneId,
          // 场内相对次序原样保留(同一场景内的键彼此可比)。
          sortOrder: s.sortOrder,
          title: s.title,
          colorLabel: s.colorLabel,
          activeVersionId: s.activeVersionId
            ? (versionIdMap.get(s.activeVersionId) ?? null)
            : null,
        }))
      );
    }
    if (versions.length) {
      await tx.insert(directorShotVersion).values(
        versions.map((v) => ({
          id: versionIdMap.get(v.id)!,
          userId,
          storyId: scene.storyId,
          shotId: shotIdMap.get(v.shotId)!,
          type: v.type,
          source: v.source,
          resourceUrl: v.resourceUrl,
          resourceThumbnailUrl: v.resourceThumbnailUrl,
          resourceMetadata: v.resourceMetadata,
          createdAt: v.createdAt,
        }))
      );
    }
  });
  return newSceneId;
}

export async function softDeleteDirectorShot(
  userId: string,
  shotId: string
): Promise<boolean> {
  const updated = await db()
    .update(directorShot)
    .set({ deletedAt: new Date() })
    .where(
      and(
        eq(directorShot.id, shotId),
        eq(directorShot.userId, userId),
        notDeleted.shot
      )
    )
    .returning({ id: directorShot.id });
  return updated.length > 0;
}

/* ------------------------------------------------------------------ */
/* shot_version 写面                                                   */
/* ------------------------------------------------------------------ */

export async function createDirectorShotVersion(
  userId: string,
  shotId: string,
  input: DirectorVersionCreateInput,
  opts: { source?: 'generated' | 'uploaded'; jobId?: string } = {}
): Promise<string | null> {
  const shot = await getShotRow(userId, shotId);
  if (!shot) return null;

  const versionId = `dsv_${getUuid()}`;
  await db().transaction(async (tx: any) => {
    if (input.shotSpecRevisionId) {
      const [current] = await tx
        .select({ revision: directorShot.currentSpecRevisionId })
        .from(directorShot)
        .where(
          and(
            eq(directorShot.id, shotId),
            eq(directorShot.userId, userId),
            notDeleted.shot
          )
        )
        .for('update');
      if (!current || current.revision !== input.shotSpecRevisionId)
        throw new Error(
          'The uploaded frame must reference the current shot specification.'
        );
    }
    await tx.insert(directorShotVersion).values({
      id: versionId,
      userId,
      storyId: shot.storyId,
      shotId,
      type: input.type,
      source: opts.source ?? 'uploaded',
      resourceUrl: input.resourceUrl,
      resourceThumbnailUrl: input.resourceThumbnailUrl ?? null,
      resourceMetadata: input.resourceMetadata ?? null,
      jobId: opts.jobId ?? null,
      shotSpecRevisionId: input.shotSpecRevisionId ?? null,
    });
    await tx
      .update(directorShot)
      .set({ activeVersionId: versionId })
      .where(and(eq(directorShot.id, shotId), eq(directorShot.userId, userId)));
  });
  return versionId;
}

/** 软删版本;若删的是激活版本,指针回退到最新剩余版本(可为 null)。 */
export async function softDeleteDirectorShotVersion(
  userId: string,
  versionId: string
): Promise<boolean> {
  const [version] = (await db()
    .select({
      id: directorShotVersion.id,
      shotId: directorShotVersion.shotId,
    })
    .from(directorShotVersion)
    .where(
      and(
        eq(directorShotVersion.id, versionId),
        eq(directorShotVersion.userId, userId),
        notDeleted.version
      )
    )
    .limit(1)) as { id: string; shotId: string }[];
  if (!version) return false;

  await db().transaction(async (tx: any) => {
    await tx
      .update(directorShotVersion)
      .set({ deletedAt: new Date() })
      .where(eq(directorShotVersion.id, versionId));

    const [shot] = await tx
      .select({ activeVersionId: directorShot.activeVersionId })
      .from(directorShot)
      .where(
        and(
          eq(directorShot.id, version.shotId),
          eq(directorShot.userId, userId)
        )
      )
      .limit(1);
    if (shot?.activeVersionId === versionId) {
      const remaining = await tx
        .select({ id: directorShotVersion.id })
        .from(directorShotVersion)
        .where(
          and(
            eq(directorShotVersion.shotId, version.shotId),
            eq(directorShotVersion.userId, userId),
            notDeleted.version
          )
        )
        .orderBy(asc(directorShotVersion.createdAt));
      const next = remaining.length ? remaining[remaining.length - 1].id : null;
      await tx
        .update(directorShot)
        .set({ activeVersionId: next })
        .where(eq(directorShot.id, version.shotId));
    }
  });
  return true;
}

/**
 * → 整 5 秒;顶部时码同一份快照里写着 `00:00:05`。
 */
const SEED_CLIP_MS = 5000;

/**
 * story 首访时板为空,自动播种 SCENE 1 + 空镜头 + **一条 5 秒占位 clip**
 *
 * ## 为什么要那条 clip
 *
 * 都在,画面是那张粉紫渐变占位图),所以它的时码是 `00:00:05`、时间轴上
 * 有一块可点的东西、`Create Video` 那颗钮有明确的作用对象。我们此前是
 * `00:00:00` + 一条空轨:用户第一眼看到的是一个"什么都没有、也不知道从
 * 哪下手"的编辑器,连"这里可以放东西"都读不出来。
 *
 * ## 幂等与回填
 *
 * 只在**这一次真的种出了 SCENE 1** 时才写(`siblings.length > 0` 已经先
 * 返回了),所以:老 story 一律不被追写;同一条 story 重复调用也只种一次
 * (第二次 sceneSiblings 就非空了)。再加一道 clip 数为 0 的防御,免得
 * 「场景被删光但 clip 还在」的边缘态被种出第二条。
 *
 * ## 占位 clip 的回收
 *
 * agent 铺轨时会从 0ms 开始放它自己的镜头,占位 clip 留在原地就会和第一条
 * 真镜头**重叠**(预览取谁全看数组顺序)。所以每次读板都查一次:视频轨上
 * 已经有非占位的 clip 了 —— 那占位的活已经干完,软删掉。
 *
 * 认它靠 `director_clip.seed_placeholder`(0077 加的一位),**不靠形状猜**:
 * 「0 起 + 5 秒整 + 镜头没版本」会误伤 agent 真做的那条恰好 5 秒、恰好在 0
 * 起、还没生成完的首镜 —— 那是删掉别人的内容。
 * 唯一的例外:占位镜头自己已经落上画面了(用户就在这一格里生成的),
 * 它就不再是占位而是内容,留着。
 */
export async function ensureDirectorBoardSeed(
  userId: string,
  storyId: string
): Promise<void> {
  const story = await getDirectorStory(userId, storyId);
  if (!story) return;
  const siblings = await sceneSiblings(userId, storyId);
  if (siblings.length > 0) {
    await reapSeedClip(userId, storyId);
    return;
  }

  const created = await createDirectorScene(userId, storyId, {
    withShot: true,
  });
  if (!created?.shotId) return;

  const existing = await db()
    .select({ id: directorClip.id })
    .from(directorClip)
    .where(
      and(
        eq(directorClip.storyId, storyId),
        eq(directorClip.userId, userId),
        isNull(directorClip.deletedAt)
      )
    )
    .limit(1);
  if (existing.length > 0) return;

  await db()
    .insert(directorClip)
    .values({
      id: `dcl_${getUuid()}`,
      userId,
      storyId,
      trackId: directorTrackId(storyId, 'video'),
      kind: 'shot',
      shotId: created.shotId,
      sortOrder: generateKeyBetween(null, null),
      timelineStartMs: 0,
      durationMs: SEED_CLIP_MS,
      sourceInMs: 0,
      sourceOutMs: SEED_CLIP_MS,
      // 认它用的显式标记(见回收那一节)。
      seedPlaceholder: true,
    });
}

/** 见 ensureDirectorBoardSeed 的「占位 clip 的回收」一节。 */
async function reapSeedClip(userId: string, storyId: string): Promise<void> {
  const videoTrackId = directorTrackId(storyId, 'video');
  const rows = (await db()
    .select({
      id: directorClip.id,
      shotId: directorClip.shotId,
      seedPlaceholder: directorClip.seedPlaceholder,
    })
    .from(directorClip)
    .where(
      and(
        eq(directorClip.trackId, videoTrackId),
        eq(directorClip.userId, userId),
        isNull(directorClip.deletedAt)
      )
    )) as { id: string; shotId: string | null; seedPlaceholder: boolean }[];

  const placeholders = rows.filter((row) => row.seedPlaceholder);
  if (placeholders.length === 0) return;
  // 轨上只有占位自己的时候不能删 —— 那正是空项目该有的样子。
  if (rows.length === placeholders.length) return;

  /* 占位镜头已经落上画面了(用户/agent 就在这一格里生成的)—— 它已经不是
     占位,是内容。留着。 */
  const shotIds = placeholders
    .map((row) => row.shotId)
    .filter((id): id is string => id !== null);
  const withMedia = new Set<string>();
  if (shotIds.length > 0) {
    const versions = (await db()
      .select({ shotId: directorShotVersion.shotId })
      .from(directorShotVersion)
      .where(
        and(
          inArray(directorShotVersion.shotId, shotIds),
          eq(directorShotVersion.userId, userId),
          notDeleted.version
        )
      )) as { shotId: string }[];
    for (const row of versions) withMedia.add(row.shotId);
  }

  const stale = placeholders
    .filter((row) => !row.shotId || !withMedia.has(row.shotId))
    .map((row) => row.id);
  if (stale.length === 0) return;
  await db()
    .update(directorClip)
    .set({ deletedAt: new Date() })
    .where(
      and(
        inArray(directorClip.id, stale),
        eq(directorClip.userId, userId),
        isNull(directorClip.deletedAt)
      )
    );
}

/* ------------------------------------------------------------------ */
/* P3 生成接线:reconcile(断线补账 + 产物落版本)                      */
/* ------------------------------------------------------------------ */

/**
 * 用户视角「还在转」的 job 状态(active-jobs.ts 同词表;QUARANTINED 不含,
 * 还原它只会得到一张永远转圈的卡)。
 */
const GENERATION_ACTIVE_STATES = [
  'ACCEPTED',
  'QUEUED',
  'DISPATCHING',
  'RUNNING',
  'RECONCILING',
  'SUSPENDED',
] as const;

/**
 * 失败记录保留最近七天;成功但未回填的付费产物和在途作业不设时间截止。
 */
const RECONCILE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const RECONCILE_JOB_MAX = 200;

/**
 * 把本 story 打标(toolParams.directorStoryId/ShotId)的生成 job 对账:
 * SUCCEEDED 且未落版本的 → 落成 source='generated' 的 shot_version 并设为
 * 激活;仍在跑的 → 返回清单供编辑器还原追单格。
 *
 * 产物落库走服务端(而不是客户端拿 assetRefs 回 POST):客户端在 job
 * 成功那一刻可能已经关了标签页,这条对账在下次进编辑器时把账补平。
 * 幂等键 = shot_version.job_id(**含软删行**:用户删掉的生成版本不复活)。
 */
export async function reconcileDirectorGenerations(
  userId: string,
  storyId: string
): Promise<DirectorReconcileResult | null> {
  const story = await getDirectorStory(userId, storyId);
  if (!story) return null;

  const since = new Date(Date.now() - RECONCILE_WINDOW_MS);
  const rows = (await db()
    .select({
      jobId: job.id,
      state: job.state,
      input: job.input,
      errorCode: job.errorCode,
      canonicalModelId: job.canonicalModelId,
      displayName: canonicalModel.displayName,
    })
    .from(job)
    .leftJoin(canonicalModel, eq(job.canonicalModelId, canonicalModel.id))
    .where(
      and(
        eq(job.ownerId, userId),
        // Uncollected paid work never expires just because the editor was closed.
        // Already collected jobs must not fill the 200-row recovery window.
        sql`NOT EXISTS (SELECT 1 FROM director_shot_version landed_version WHERE landed_version.job_id = ${job.id})`,
        or(
          inArray(job.state, ['SUCCEEDED', ...GENERATION_ACTIVE_STATES]),
          gt(job.createdAt, since)
        ),
        // 粗筛(storyId 里的 `_` 是 LIKE 单字符通配,只会放宽不会漏);
        // 精筛在下面的 JS 解析 —— world-shots 同款两段式。
        sql`${job.input} LIKE ${`%${storyId}%`}`
      )
    )
    .orderBy(desc(job.createdAt))
    .limit(RECONCILE_JOB_MAX)) as {
    jobId: string;
    state: string;
    input: string;
    errorCode: string | null;
    canonicalModelId: string;
    displayName: string | null;
  }[];

  const tagged = rows
    .map((row) => ({ row, ref: directorShotOfJobInput(row.input) }))
    .filter(
      (
        entry
      ): entry is {
        row: (typeof rows)[number];
        ref: { storyId: string; shotId: string };
      } => entry.ref !== null && entry.ref.storyId === storyId
    );

  const liveRows = tagged.length
    ? await db()
        .select({ id: directorShot.id })
        .from(directorShot)
        .where(
          and(
            inArray(
              directorShot.id,
              tagged.map((entry) => entry.ref.shotId)
            ),
            eq(directorShot.userId, userId),
            eq(directorShot.storyId, storyId),
            notDeleted.shot
          )
        )
    : [];
  const liveIds = new Set(liveRows.map((row: { id: string }) => row.id));
  const active = tagged
    .filter((entry) => liveIds.has(entry.ref.shotId))
    .filter((entry) =>
      (GENERATION_ACTIVE_STATES as readonly string[]).includes(entry.row.state)
    )
    .map((entry) => ({
      jobId: entry.row.jobId,
      shotId: entry.ref.shotId,
      modelName: entry.row.displayName ?? entry.row.canonicalModelId,
    }));

  const failed = tagged
    .filter((entry) => liveIds.has(entry.ref.shotId))
    .filter((entry) =>
      ['FAILED', 'CANCELED', 'EXPIRED'].includes(entry.row.state)
    )
    .map((entry) => ({
      jobId: entry.row.jobId,
      shotId: entry.ref.shotId,
      modelName: entry.row.displayName ?? entry.row.canonicalModelId,
      errorCode: entry.row.errorCode,
    }));

  const succeeded = tagged.filter((entry) => entry.row.state === 'SUCCEEDED');
  if (succeeded.length === 0) return { landed: 0, active, failed };

  const succeededJobIds = succeeded.map((entry) => entry.row.jobId);
  const existing = (await db()
    .select({ jobId: directorShotVersion.jobId })
    .from(directorShotVersion)
    .where(
      and(
        eq(directorShotVersion.userId, userId),
        inArray(directorShotVersion.jobId, succeededJobIds)
      )
    )) as { jobId: string | null }[];
  const alreadyLanded = new Set(existing.map((row) => row.jobId));

  const pending = succeeded.filter(
    (entry) => !alreadyLanded.has(entry.row.jobId)
  );
  if (pending.length === 0) return { landed: 0, active, failed };

  // 目标镜头必须还在本 story 里活着 —— 镜头已删的产物不落(资产库仍有)。
  const shotIds = [...new Set(pending.map((entry) => entry.ref.shotId))];
  const shots = (await db()
    .select({ id: directorShot.id, storyId: directorShot.storyId })
    .from(directorShot)
    .where(
      and(
        inArray(directorShot.id, shotIds),
        eq(directorShot.userId, userId),
        notDeleted.shot
      )
    )) as { id: string; storyId: string }[];
  const liveShots = new Set(
    shots.filter((shot) => shot.storyId === storyId).map((shot) => shot.id)
  );

  const assetRows = (await db()
    .select({
      jobId: mediaAsset.jobId,
      r2Key: mediaAsset.r2Key,
      contentType: mediaAsset.contentType,
      width: mediaAsset.width,
      height: mediaAsset.height,
      durationMs: mediaAsset.durationMs,
    })
    .from(mediaAsset)
    .where(
      and(
        inArray(
          mediaAsset.jobId,
          pending.map((entry) => entry.row.jobId)
        ),
        eq(mediaAsset.ownerId, userId),
        eq(mediaAsset.state, 'STORED')
      )
    )
    .orderBy(asc(mediaAsset.createdAt))) as {
    jobId: string | null;
    r2Key: string;
    contentType: string;
    width: number | null;
    height: number | null;
    durationMs: number | null;
  }[];
  const firstAssetByJob = new Map<string, (typeof assetRows)[number]>();
  for (const asset of assetRows) {
    if (asset.jobId && !firstAssetByJob.has(asset.jobId)) {
      firstAssetByJob.set(asset.jobId, asset);
    }
  }

  let landed = 0;
  const placements: NonNullable<DirectorReconcileResult['placements']> = [];
  // 旧的先落:激活指针每落一版就前移一次,最终停在最新一版上。
  for (const entry of [...pending].reverse()) {
    const shotId = entry.ref.shotId;
    if (!liveShots.has(shotId)) continue;
    const asset = firstAssetByJob.get(entry.row.jobId);
    if (!asset) {
      active.push({
        jobId: entry.row.jobId,
        shotId,
        modelName: entry.row.displayName ?? entry.row.canonicalModelId,
      });
      continue; // Paid output is still becoming visible; do not export stale footage.
    }
    const resourceUrl = assetUrl(asset.r2Key);
    if (!resourceUrl) continue; // 媒体基址未配,拼不出 URL(部署配置故障)。

    if (!/^(image|video)\//.test(asset.contentType)) continue;
    const isImage = asset.contentType.startsWith('image/');
    const metadata: DirectorResourceMetadata = {
      mediaType: isImage ? 'image' : 'video',
      ...(asset.width ? { width: asset.width } : {}),
      ...(asset.height ? { height: asset.height } : {}),
      ...(asset.durationMs ? { duration: asset.durationMs / 1000 } : {}),
    };
    const versionId = `dsv_${getUuid()}`;
    const guard = await prepareDirectorResultActivation(userId, shotId);
    await db().transaction(async (tx: any) => {
      /*
       * 幂等由 uq_director_shot_version_job(0056,job_id 部分唯一索引)
       * 背书:并发对账(双标签页/设备)双双走到这里时只有一个 INSERT
       * 真落行 —— READ COMMITTED 下 SELECT 复查挡不住,唯一约束才行。
       * returning 只回真插入的行,冲突方不动激活指针、不计 landed。
       */
      const inserted = await tx
        .insert(directorShotVersion)
        .values({
          id: versionId,
          userId,
          storyId,
          shotId,
          type: isImage ? 'image' : 'video',
          source: 'generated',
          resourceUrl,
          resourceThumbnailUrl: null,
          resourceMetadata: metadata,
          jobId: entry.row.jobId,
        })
        .onConflictDoNothing()
        .returning({ id: directorShotVersion.id });
      if (inserted.length === 0) return;
      const { mutedClips: _mutedClips, ...placement } =
        await activateDirectorResult(
          tx,
          userId,
          shotId,
          versionId,
          entry.row.jobId,
          guard
        );
      placements.push({
        jobId: entry.row.jobId,
        shotId,
        versionId,
        ...placement,
      });
      landed += 1;
    });
  }

  return { landed, active, failed, placements };
}
