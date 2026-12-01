/**
 * 模板表(0050)的读写面。
 *
 * - 前台:`listTemplates` 只出 live,游标 (sort_order desc, id desc);
 *   `presetFromRow` 把 R2 键投影成公开 URL(assetUrl),图像模板的比例/档位/
 * - 同步:`upsertSyncedTemplates` ON CONFLICT(id) DO UPDATE —— **不覆盖 status**,
 *   管理端下架的条目不会被重同步拉回。
 * - 管理端:分页列表(含 hidden)+ CRUD。
 *
 * 游标不复用 shared/lib/cursor.ts:那份钉死 {createdAt,id},这里排序键是
 *
 * 词表(TEMPLATE_RESOURCE_TYPES 等)拆到同目录 template-vocab.ts(零 import),
 * 好让同步脚本的纯函数单测不必拉动这里的 db()/assetUrl 依赖;此处 `export *`
 * 把词表原样透出,消费方仍旧只从这一处导入。
 */
import {
  and,
  count,
  desc,
  eq,
  inArray,
  lt,
  notInArray,
  or,
  sql,
} from 'drizzle-orm';
import { z } from 'zod';

import { template, templateToolIntro } from '@/config/db/schema';
import { db } from '@/core/db';
import { assetUrl } from '@/shared/blocks/image-suite/asset-url';
import {
  ASPECT_RATIOS,
  MODEL_BY_FORM_ID,
  RESOLUTION_TIERS,
  type TemplatePreset,
} from '@/shared/blocks/image-suite/template-presets';
import type { AspectRatio, ResolutionTier } from '@/shared/blocks/image-suite/types';

import type { TemplateResourceType, TemplateStatus } from './template-vocab';

export * from './template-vocab';

/** API 路由的缓存头(下一批任务里的 route handler 从这里导入,不能从 route 文件多导出)。 */
export const TEMPLATES_CACHE_CONTROL =
  'public, s-maxage=60, stale-while-revalidate=300';

export type TemplateRow = typeof template.$inferSelect;
export type NewTemplateRow = typeof template.$inferInsert;
export type TemplateIntroRow = typeof templateToolIntro.$inferInsert;

export interface TemplateMedia {
  r2Key: string;
  width?: number;
  height?: number;
  duration?: number;
}
export interface TemplateContent {
  tag?: string;
  cover?: TemplateMedia;
  video?: TemplateMedia;
  pano?: TemplateMedia;
  /**
   * world 模板的高斯泼溅(.spz,full_res 档)—— 漫游底座的首选。有它就渲染真 3D
   * 场景,没有才退回 `pano` 的贴图球(2560×1280 的等距柱状图放大 6 倍会糊,
   * 见 world-suite/splat-viewer.tsx 头注)。
   */
  splat?: TemplateMedia;
  splatPreview?: TemplateMedia;
  inputImage?: TemplateMedia;
  worldId?: string;
  sourceWorldUrl?: string;
  /** character 模板:风格 label(与 character-suite/data.ts 的 CHARACTER_STYLES 同词表),Recreate 预填用。 */
  style?: string;
}

export interface TemplateCursor {
  sortOrder: number;
  id: string;
}

const CursorSchema = z.object({ s: z.number().int(), i: z.string().min(1) });

export function encodeTemplateCursor(cursor: TemplateCursor): string {
  return Buffer.from(
    JSON.stringify({ s: cursor.sortOrder, i: cursor.id })
  ).toString('base64url');
}

export function decodeTemplateCursor(token: string): TemplateCursor | null {
  try {
    const parsed = CursorSchema.safeParse(
      JSON.parse(Buffer.from(token, 'base64url').toString('utf8'))
    );
    return parsed.success ? { sortOrder: parsed.data.s, id: parsed.data.i } : null;
  } catch {
    return null;
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v : undefined);
const positive = (v: unknown) =>
  typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined;

function mediaUrl(media: TemplateMedia | undefined): string | undefined {
  if (!media?.r2Key) return undefined;
  return assetUrl(media.r2Key) ?? undefined;
}

function referenceUrls(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const urls = value.flatMap((entry) => {
    if (!isRecord(entry)) return [];
    const url = text(entry.imageUrl) ?? text(entry.url);
    return url && /^https:\/\//i.test(url) ? [url] : [];
  });
  return urls.length ? [...new Set(urls)] : undefined;
}

function modelIdFromFormId(formId: string | null): string | undefined {
  if (!formId) return undefined;
  const model = formId.split(':').pop();
  return model ? MODEL_BY_FORM_ID[model] : undefined;
}

/** 行 → 前端形状。媒体 URL 一律由 R2 键现拼,不存 URL。 */
export function presetFromRow(row: TemplateRow): TemplatePreset {
  const content = (row.content ?? {}) as TemplateContent;
  const input = isRecord(row.originInput) ? row.originInput : {};
  const aspect = text(input.aspectRatio);
  const resolution = text(input.resolution)?.toUpperCase();
  const imageCount = positive(input.imageCount);
  const refs = referenceUrls(input.visualReferences);
  const canonicalModelId = modelIdFromFormId(row.formId);
  const cover = content.cover;
  const video = content.video;
  const poster = mediaUrl(cover) ?? mediaUrl(content.pano) ?? '';
  const panoUrl = mediaUrl(content.pano);
  const splatUrl = mediaUrl(content.splat);
  const splatPreviewUrl = mediaUrl(content.splatPreview);
  const inputImageUrl = mediaUrl(content.inputImage);
  const style = text(content.style);
  return {
    id: row.id,
    name: row.name,
    poster,
    posterWidth: cover?.width ?? video?.width ?? 1200,
    posterHeight: cover?.height ?? video?.height ?? 800,
    ...(mediaUrl(video) ? { videoUrl: mediaUrl(video) } : {}),
    ...(video?.duration ? { videoDuration: video.duration } : {}),
    ...(content.tag ? { tag: content.tag } : {}),
    prompt: row.prompt,
    ...(refs ? { refs } : {}),
    ...(canonicalModelId ? { canonicalModelId } : {}),
    ...(aspect && ASPECT_RATIOS.has(aspect as AspectRatio)
      ? { aspectRatio: aspect as AspectRatio }
      : {}),
    ...(resolution && RESOLUTION_TIERS.has(resolution as ResolutionTier)
      ? { resolutionTier: resolution as ResolutionTier }
      : {}),
    ...(imageCount ? { imageCount } : {}),
    ...(typeof input.autoEnhancePrompt === 'boolean'
      ? { autoPolish: input.autoEnhancePrompt }
      : {}),
    resourceType: row.resourceType as TemplateResourceType,
    tool: row.tool,
    ...(panoUrl ? { panoUrl } : {}),
    ...(splatUrl ? { splatUrl } : {}),
    ...(splatPreviewUrl ? { splatPreviewUrl } : {}),
    ...(inputImageUrl ? { inputImageUrl } : {}),
    ...(style ? { style } : {}),
    ...(row.formId ? { formId: row.formId } : {}),
    ...(isRecord(row.originInput) ? { originInput: row.originInput } : {}),
  };
}

export async function listTemplates({
  resourceType,
  tools,
  cursor,
  pageSize = 20,
}: {
  resourceType: TemplateResourceType;
  tools?: readonly string[];
  cursor?: TemplateCursor;
  pageSize?: number;
}): Promise<{ items: TemplatePreset[]; nextCursor: string | null; hasMore: boolean }> {
  const limit = Math.min(Math.max(pageSize, 1), 100);
  const rows: TemplateRow[] = await db()
    .select()
    .from(template)
    .where(
      and(
        eq(template.resourceType, resourceType),
        eq(template.status, 'live'),
        tools && tools.length ? inArray(template.tool, [...tools]) : undefined,
        cursor
          ? or(
              lt(template.sortOrder, cursor.sortOrder),
              and(eq(template.sortOrder, cursor.sortOrder), lt(template.id, cursor.id))
            )
          : undefined
      )
    )
    .orderBy(desc(template.sortOrder), desc(template.id))
    .limit(limit + 1);
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const last = page.at(-1);
  return {
    items: page.map(presetFromRow),
    nextCursor:
      hasMore && last ? encodeTemplateCursor({ sortOrder: last.sortOrder, id: last.id }) : null,
    hasMore,
  };
}

export async function getTemplate(id: string): Promise<TemplateRow | undefined> {
  const [row] = await db().select().from(template).where(eq(template.id, id)).limit(1);
  return row;
}

export interface TemplateIntro {
  tool: string;
  title: string;
  description: string;
  previewVideoUrl: string | null;
}

export async function getToolIntro(tool: string): Promise<TemplateIntro | null> {
  const [row] = await db()
    .select()
    .from(templateToolIntro)
    .where(eq(templateToolIntro.tool, tool))
    .limit(1);
  if (!row) return null;
  return {
    tool: row.tool,
    title: row.title,
    description: row.description,
    previewVideoUrl: row.previewVideoR2Key ? (assetUrl(row.previewVideoR2Key) ?? null) : null,
  };
}

/** 同步写入:覆盖同步字段,**不**覆盖 status(管理端下架不可被拉回)。 */
export async function upsertSyncedTemplates(rows: NewTemplateRow[]): Promise<void> {
  if (rows.length === 0) return;
  const now = new Date();
  await db()
    .insert(template)
    .values(rows.map((row) => ({ ...row, syncedAt: now })))
    .onConflictDoUpdate({
      target: template.id,
      set: {
        resourceType: sql`excluded.resource_type`,
        tool: sql`excluded.tool`,
        name: sql`excluded.name`,
        prompt: sql`excluded.prompt`,
        formId: sql`excluded.form_id`,
        originInput: sql`excluded.origin_input`,
        content: sql`excluded.content`,
        sortOrder: sql`excluded.sort_order`,
        source: sql`excluded.source`,
        sourceUrl: sql`excluded.source_url`,
        syncedAt: sql`excluded.synced_at`,
        updatedAt: now,
      },
    });
}

/**
 * 行、不碰已 hidden 的)。`listedIds` 为空时什么都不做 —— 空清单更可能是拉取
 */
export async function hideSyncedTemplatesMissingFrom(
  resourceType: TemplateResourceType,
  listedIds: readonly string[]
): Promise<number> {
  if (listedIds.length === 0) return 0;
  const rows = await db()
    .update(template)
    .set({ status: 'hidden', updatedAt: new Date() })
    .where(
      and(
        eq(template.resourceType, resourceType),
        eq(template.source, 'builtin'),
        eq(template.status, 'live'),
        notInArray(template.id, [...listedIds])
      )
    )
    .returning({ id: template.id });
  return rows.length;
}

export async function upsertToolIntros(rows: TemplateIntroRow[]): Promise<void> {
  if (rows.length === 0) return;
  await db()
    .insert(templateToolIntro)
    .values(rows)
    .onConflictDoUpdate({
      target: templateToolIntro.tool,
      set: {
        title: sql`excluded.title`,
        description: sql`excluded.description`,
        previewVideoR2Key: sql`excluded.preview_video_r2_key`,
        updatedAt: new Date(),
      },
    });
}

export async function listTemplatesAdmin({
  resourceType,
  tool,
  status,
  page,
  limit,
}: {
  resourceType?: TemplateResourceType;
  tool?: string;
  status?: TemplateStatus;
  page: number;
  limit: number;
}): Promise<{ items: TemplateRow[]; total: number }> {
  const where = and(
    resourceType ? eq(template.resourceType, resourceType) : undefined,
    tool ? eq(template.tool, tool) : undefined,
    status ? eq(template.status, status) : undefined
  );
  const [{ total }] = await db().select({ total: count() }).from(template).where(where);
  const items: TemplateRow[] = await db()
    .select()
    .from(template)
    .where(where)
    .orderBy(desc(template.sortOrder), desc(template.id))
    .limit(limit)
    .offset((Math.max(page, 1) - 1) * limit);
  return { items, total: Number(total) };
}

export async function createTemplate(row: NewTemplateRow): Promise<TemplateRow> {
  const [created] = await db().insert(template).values(row).returning();
  return created;
}

export async function updateTemplate(
  id: string,
  patch: Partial<Pick<NewTemplateRow, 'name' | 'prompt' | 'tool' | 'sortOrder' | 'status'>>
): Promise<TemplateRow | undefined> {
  const [updated] = await db()
    .update(template)
    .set(patch)
    .where(eq(template.id, id))
    .returning();
  return updated;
}

export async function deleteTemplate(id: string): Promise<void> {
  await db().delete(template).where(eq(template.id, id));
}
