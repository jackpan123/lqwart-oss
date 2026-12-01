/**
 * Series 剧本档案(0108,S3)的读写面:一部剧(project)一份长文档。
 *
 * 写面只有 upsert(按 project_id 冲突更新)—— Quick Start 建剧时落第一
 * 份,重导入/重解析覆盖同一份。属主校验:INSERT 路径靠复合外键
 * (project_id, user_id → director_project)把「别人的 project」打成 FK
 * 违例;UPDATE 路径靠 setWhere(userId) 兜底 —— 缺了后者,知道 projectId
 * 就能覆写别人的文档(冲突更新不重查未改列的 FK)。
 */
import 'server-only';

import { and, eq, isNull, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import {
  directorProject,
  directorSeriesDoc,
  directorStory,
} from '@/config/db/schema';
import {
  ScriptParseOutput,
  type ScriptParseOutput as ScriptParseOutputData,
} from '@/shared/contracts/director-script';
import { getUuid } from '@/shared/lib/hash';

export interface DirectorSeriesDoc {
  id: string;
  projectId: string;
  title: string;
  outline: string;
  /** 导入的剧本原文;未导入为空串。 */
  fullText: string;
  /** 解析产物;没跑过 / 解析失败 / 库里有脏数据为 null(读面收口)。 */
  parsed: ScriptParseOutputData | null;
  episodeCount: number | null;
  episodeSeconds: number | null;
  createdAt: number;
  updatedAt: number;
}

interface SeriesDocRow {
  id: string;
  projectId: string;
  title: string;
  outline: string;
  fullText: string;
  parsedJson: unknown;
  episodeCount: number | null;
  episodeSeconds: number | null;
  createdAt: Date;
  updatedAt: Date;
}

const SERIES_DOC_COLUMNS = {
  id: directorSeriesDoc.id,
  projectId: directorSeriesDoc.projectId,
  title: directorSeriesDoc.title,
  outline: directorSeriesDoc.outline,
  fullText: directorSeriesDoc.fullText,
  parsedJson: directorSeriesDoc.parsedJson,
  episodeCount: directorSeriesDoc.episodeCount,
  episodeSeconds: directorSeriesDoc.episodeSeconds,
  createdAt: directorSeriesDoc.createdAt,
  updatedAt: directorSeriesDoc.updatedAt,
};

function rowToDoc(row: SeriesDocRow): DirectorSeriesDoc {
  return {
    id: row.id,
    projectId: row.projectId,
    title: row.title,
    outline: row.outline,
    fullText: row.fullText,
    /* 值域在读面收口(同 storyToContract 的 aspectRatio 纪律):parsed_json
       是 jsonb 裸列,脏值(手工改库/契约演进)当「没解析过」而不是原样
       透出去 —— 下游 read_series_script 直接把它喂给 agent。 */
    parsed:
      row.parsedJson == null
        ? null
        : (ScriptParseOutput.safeParse(row.parsedJson).data ?? null),
    episodeCount: row.episodeCount ?? null,
    episodeSeconds: row.episodeSeconds ?? null,
    createdAt: row.createdAt.getTime(),
    updatedAt: row.updatedAt.getTime(),
  };
}

/**
 * 建/覆一部剧的档案。project 不属于该用户时:INSERT 撞 FK 违例(抛),
 * UPDATE 被 setWhere 吞掉(回 null)—— 路由侧两种都按非致命处理
 * (剧集本身已建成,文档失败不该让用户进不了编辑器)。
 */
export async function upsertDirectorSeriesDoc(
  userId: string,
  projectId: string,
  data: {
    title: string;
    outline: string;
    fullText?: string;
    parsed?: ScriptParseOutputData | null;
    episodeCount: number;
    episodeSeconds: number;
  }
): Promise<DirectorSeriesDoc | null> {
  const [row] = (await db()
    .insert(directorSeriesDoc)
    .values({
      id: `dsd_${getUuid()}`,
      userId,
      projectId,
      title: data.title,
      outline: data.outline,
      fullText: data.fullText ?? '',
      parsedJson: data.parsed ?? null,
      episodeCount: data.episodeCount,
      episodeSeconds: data.episodeSeconds,
    })
    .onConflictDoUpdate({
      target: directorSeriesDoc.projectId,
      set: {
        title: data.title,
        outline: data.outline,
        fullText: data.fullText ?? '',
        parsedJson: data.parsed ?? null,
        episodeCount: data.episodeCount,
        episodeSeconds: data.episodeSeconds,
        updatedAt: sql`now()`,
      },
      // 冲突的是别人的行时不更新(见头注)—— 冲突更新不重查未改列的 FK,
      // 没有这道 WHERE,知道 projectId 就能覆写别人的文档。
      setWhere: eq(directorSeriesDoc.userId, userId),
    })
    .returning(SERIES_DOC_COLUMNS)) as SeriesDocRow[];
  return row ? rowToDoc(row) : null;
}

/** 读一部剧的档案;查无此 doc(含别人的 project)回 null。 */
export async function getDirectorSeriesDocForUser(
  userId: string,
  projectId: string
): Promise<DirectorSeriesDoc | null> {
  const rows = (await db()
    .select(SERIES_DOC_COLUMNS)
    .from(directorSeriesDoc)
    .where(
      and(
        eq(directorSeriesDoc.userId, userId),
        eq(directorSeriesDoc.projectId, projectId)
      )
    )
    .limit(1)) as SeriesDocRow[];
  return rows[0] ? rowToDoc(rows[0]) : null;
}

/** Replace editorial planning without rebuilding existing episodes or media. */
export async function reviseDirectorSeriesPlan(
  userId: string,
  projectId: string,
  input: {
    expectedUpdatedAt: number;
    parsed: ScriptParseOutputData;
    episodeSeconds: number;
  }
): Promise<DirectorSeriesDoc> {
  const parsed = ScriptParseOutput.parse(input.parsed);
  if (parsed.episodes.some((episode, index) => episode.index !== index + 1))
    throw new Error('Episode indexes must be consecutive from one.');
  if (
    !Number.isInteger(input.episodeSeconds) ||
    input.episodeSeconds < 30 ||
    input.episodeSeconds > 600
  )
    throw new Error('Invalid episode duration.');
  return db().transaction(async (tx: any) => {
    const [project] = await tx
      .select()
      .from(directorProject)
      .where(
        and(
          eq(directorProject.id, projectId),
          eq(directorProject.userId, userId),
          isNull(directorProject.deletedAt)
        )
      )
      .for('update');
    if (!project) throw new Error('Project not found.');
    const [previous] = await tx
      .select(SERIES_DOC_COLUMNS)
      .from(directorSeriesDoc)
      .where(
        and(
          eq(directorSeriesDoc.projectId, projectId),
          eq(directorSeriesDoc.userId, userId)
        )
      )
      .for('update');
    if (!previous || previous.updatedAt.getTime() !== input.expectedUpdatedAt)
      throw new Error('The series plan changed. Reload before saving.');
    const episodes = await tx
      .select({ index: directorStory.episodeNo })
      .from(directorStory)
      .where(
        and(
          eq(directorStory.projectId, projectId),
          eq(directorStory.userId, userId),
          isNull(directorStory.deletedAt)
        )
      );
    if (
      episodes.some(
        (episode: { index: number | null }) =>
          (episode.index ?? 0) > parsed.episodes.length
      )
    )
      throw new Error('The revised plan cannot remove an existing episode.');
    const [saved] = await tx
      .update(directorSeriesDoc)
      .set({
        parsedJson: parsed,
        episodeCount: parsed.episodes.length,
        episodeSeconds: input.episodeSeconds,
        updatedAt: new Date(),
      })
      .where(eq(directorSeriesDoc.id, previous.id))
      .returning(SERIES_DOC_COLUMNS);
    return rowToDoc(saved);
  });
}
