import 'server-only';

import { sql } from 'drizzle-orm';

import { db } from '@/core/db';
import { job } from '@/config/db/schema';

/**
 * 任务」):本 story 名下还没到终态的生成作业。归属按 owner + 作业入参里的
 * directorStoryId 判定(与制作预算余量同一口径)。
 */
export interface DirectorStoryTask {
  id: string;
  mediaType: string;
  canonicalModelId: string;
  state: string;
  createdAt: number;
  /**
   * 锚点图单(create_anchors,入参 `toolParams.directorAnchor`)的归属:
   * 画布据此在对应角色 / 场景 / 道具卡的图位上挂「生成中」—— 实体要等图
   * 出来才落库,生成中画布上没有别的东西可指。其余作业为 null。
   */
  anchor: {
    kind: 'character' | 'location' | 'prop';
    name: string;
    /** 给已有锚点补的视图(director-anchor-views.ts):画布挂第二图位。 */
    view?: 'multi_view' | 'face_id';
  } | null;
}

const ANCHOR_KINDS = new Set(['character', 'location', 'prop']);

function anchorOf(
  kind: unknown,
  name: unknown,
  view: unknown
): DirectorStoryTask['anchor'] {
  if (typeof kind !== 'string' || !ANCHOR_KINDS.has(kind)) return null;
  if (typeof name !== 'string') return null;
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > 200) return null;
  return {
    kind: kind as 'character' | 'location' | 'prop',
    name: trimmed,
    ...(view === 'multi_view' || view === 'face_id' ? { view } : {}),
  };
}

export async function listDirectorStoryTasks(
  userId: string,
  storyId: string
): Promise<DirectorStoryTask[]> {
  const result = await db().execute(sql`
    SELECT ${job.id} AS id, ${job.mediaType} AS media_type,
           ${job.canonicalModelId} AS canonical_model_id, ${job.state} AS state,
           ${job.createdAt} AS created_at,
           ${job.input}::jsonb->'toolParams'->'directorAnchor'->>'kind' AS anchor_kind,
           ${job.input}::jsonb->'toolParams'->'directorAnchor'->>'name' AS anchor_name,
           ${job.input}::jsonb->'toolParams'->'directorAnchor'->>'view' AS anchor_view
    FROM ${job}
    WHERE ${job.ownerType} = 'user' AND ${job.ownerId} = ${userId}
      AND ${job.terminalAt} IS NULL
      AND ${job.input}::jsonb->'toolParams'->>'directorStoryId' = ${storyId}
    ORDER BY ${job.createdAt} ASC
    LIMIT 50
  `);
  const rows = (
    Array.isArray(result)
      ? result
      : ((result as { rows?: unknown[] } | null)?.rows ?? [])
  ) as Record<string, unknown>[];
  return rows.map((row) => ({
    id: String(row.id),
    mediaType: String(row.media_type),
    canonicalModelId: String(row.canonical_model_id),
    state: String(row.state),
    createdAt: new Date(row.created_at as string).getTime(),
    anchor: anchorOf(row.anchor_kind, row.anchor_name, row.anchor_view),
  }));
}
