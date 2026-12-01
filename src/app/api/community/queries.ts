/**
 * 社区 feed 的读面（0075）—— `/api/community/*` 两条路由与
 * `/suite/director/feed/*` 的服务端渲染共用。
 *
 * 只读、只出已发布行：`published_at IS NULL` 的品类与帖子在这里就被挡掉，
 * 上层拿不到未上架的东西。
 *
 * 媒体一律 R2 键 → `assetUrl()` 现拼公开 URL；缺 `NEXT_PUBLIC_MEDIA_BASE_URL`
 * 时 `assetUrl` 回 null，那条帖子整条丢弃 —— 宁可少一张卡，也不吐一个必然
 * 404 的 `<img>`（与 template 读面同一条纪律）。
 *
 * 放在 `src/app/api/community/` 而不是 `shared/models/`：这一簇的读写只有
 * 社区 feed 一个消费方，路由与页面都在同一棵子树里；Next 只把 `route.ts`
 * 当路由，同目录的普通模块不会被当成端点。
 */
import { and, desc, eq, inArray, isNotNull, lt, or, sql } from 'drizzle-orm';

import { communityCategory, communityPost, user } from '@/config/db/schema';
import { db } from '@/core/db';
import { assetUrl } from '@/shared/blocks/image-suite/asset-url';
import {
  POST_KINDS_BY_SURFACE,
  type CommunityCategory,
  type CommunityPost,
  type CommunitySurface,
} from '@/shared/contracts/community';

/** 与 /api/templates 同一档：边缘 60s，过期 5 分钟内先回旧值再刷新。 */
export const COMMUNITY_CACHE_CONTROL =
  'public, s-maxage=60, stale-while-revalidate=300';

export const COMMUNITY_SECTION_PAGE_SIZE = 10;
/** 全量 feed 页每页拉多少。 */
export const COMMUNITY_FEED_PAGE_SIZE = 30;

export interface CommunityCursor {
  sortOrder: number;
  id: string;
}

/**
 * 游标不复用 shared/lib/cursor.ts —— 那份钉死 {createdAt,id}，这里的排序键是
 * (sort_order desc, id desc)，形状不同（与 template 游标同款理由）。
 */
export function encodeCommunityCursor(cursor: CommunityCursor): string {
  return Buffer.from(
    JSON.stringify({ s: cursor.sortOrder, i: cursor.id })
  ).toString('base64url');
}

export function decodeCommunityCursor(token: string): CommunityCursor | null {
  try {
    const parsed = JSON.parse(Buffer.from(token, 'base64url').toString('utf8'));
    if (
      typeof parsed?.s === 'number' &&
      Number.isInteger(parsed.s) &&
      typeof parsed?.i === 'string' &&
      parsed.i.length > 0
    ) {
      return { sortOrder: parsed.s, id: parsed.i };
    }
    return null;
  } catch {
    return null;
  }
}

type CategoryRow = typeof communityCategory.$inferSelect;
type PostRow = typeof communityPost.$inferSelect;
/** 帖子 + 左连出来的作者两列（作者可缺席）。 */
type PostWithCreatorRow = {
  post: PostRow;
  creatorName: string | null;
  creatorImage: string | null;
};

/**
 * 某个面的可见品类 + 各自的已发布帖数。
 *
 * 帖数现算（LEFT JOIN + COUNT），不落冗余计数列：计数列必然漂移，而这两张表
 * 的量级（品类个位数、帖子百级）现算的代价可以忽略。
 */
export async function listCommunityCategories(
  surface: CommunitySurface
): Promise<CommunityCategory[]> {
  /*
   * 显式标注行类型：`db()` 的返回是运行时挑方言的松类型（同 template.ts 的
   * `const rows: TemplateRow[] = await db()…`），不标注这里全是 implicit any。
   */
  const rows: Array<{
    category: CategoryRow;
    publishedPostCount: number;
  }> = await db()
    .select({
      category: communityCategory,
      publishedPostCount: sql<number>`count(${communityPost.id})::int`,
    })
    .from(communityCategory)
    .leftJoin(
      communityPost,
      and(
        eq(communityPost.categoryId, communityCategory.id),
        isNotNull(communityPost.publishedAt)
      )
    )
    .where(
      and(
        eq(communityCategory.surface, surface),
        isNotNull(communityCategory.publishedAt)
      )
    )
    .groupBy(communityCategory.id)
    .orderBy(desc(communityCategory.sortOrder), communityCategory.id);

  return rows.map(({ category, publishedPostCount }) =>
    categoryFromRow(category, publishedPostCount)
  );
}

/** 单个品类（feed 页的 SSR 头 + generateMetadata 用）。未上架当作不存在。 */
export async function getCommunityCategory(
  surface: CommunitySurface,
  slug: string
): Promise<CommunityCategory | null> {
  const [row]: CategoryRow[] = await db()
    .select()
    .from(communityCategory)
    .where(
      and(
        eq(communityCategory.surface, surface),
        eq(communityCategory.slug, slug),
        isNotNull(communityCategory.publishedAt)
      )
    )
    .limit(1);
  return row ? categoryFromRow(row, 0) : null;
}

function categoryFromRow(
  row: CategoryRow,
  publishedPostCount: number
): CommunityCategory {
  return {
    id: row.id,
    surface: row.surface as CommunitySurface,
    slug: row.slug,
    label: row.label,
    blurb: row.blurb,
    iconSlug: row.iconSlug,
    sortOrder: row.sortOrder,
    publishedPostCount,
  };
}

export interface CommunityFeedQuery {
  surface: CommunitySurface;
  /** 品类 id（`{surface}:{slug}`）。不传 = 全面混排。 */
  categoryId?: string;
  cursor?: CommunityCursor;
  pageSize?: number;
}

export async function listCommunityPosts({
  surface,
  categoryId,
  cursor,
  pageSize = COMMUNITY_SECTION_PAGE_SIZE,
}: CommunityFeedQuery): Promise<{
  items: CommunityPost[];
  nextCursor: string | null;
  hasMore: boolean;
}> {
  const limit = Math.min(Math.max(pageSize, 1), 100);
  const kinds = POST_KINDS_BY_SURFACE[surface];
  const rows: PostWithCreatorRow[] = await db()
    .select({ post: communityPost, creatorName: user.name, creatorImage: user.image })
    .from(communityPost)
    /* 作者是可选的：curated 展示位没有 creator_user_id，left join 出 NULL。 */
    .leftJoin(user, eq(user.id, communityPost.creatorUserId))
    .where(
      and(
        eq(communityPost.surface, surface),
        isNotNull(communityPost.publishedAt),
        inArray(communityPost.postKind, [...kinds]),
        categoryId ? eq(communityPost.categoryId, categoryId) : undefined,
        cursor
          ? or(
              lt(communityPost.sortOrder, cursor.sortOrder),
              and(
                eq(communityPost.sortOrder, cursor.sortOrder),
                lt(communityPost.id, cursor.id)
              )
            )
          : undefined
      )
    )
    .orderBy(desc(communityPost.sortOrder), desc(communityPost.id))
    .limit(limit + 1);

  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const last = page.at(-1);
  const items = page
    .map((row) => postFromRow(row.post, row.creatorName, row.creatorImage))
    .filter((post): post is CommunityPost => post !== null);
  return {
    items,
    nextCursor:
      hasMore && last
        ? encodeCommunityCursor({
            sortOrder: last.post.sortOrder,
            id: last.post.id,
          })
        : null,
    hasMore,
  };
}

/** 单帖（详情页）。未发布当作不存在。 */
export async function getCommunityPost(
  id: string
): Promise<{ post: CommunityPost; categorySlug: string } | null> {
  const [row]: PostWithCreatorRow[] = await db()
    .select({ post: communityPost, creatorName: user.name, creatorImage: user.image })
    .from(communityPost)
    .leftJoin(user, eq(user.id, communityPost.creatorUserId))
    .where(and(eq(communityPost.id, id), isNotNull(communityPost.publishedAt)))
    .limit(1);
  if (!row) return null;
  const post = postFromRow(row.post, row.creatorName, row.creatorImage);
  return post ? { post, categorySlug: post.categorySlug } : null;
}

/** 行 → 契约形状。媒体 URL 拼不出来（缺媒体域配置）时整条丢弃，返回 null。 */
function postFromRow(
  row: PostRow,
  creatorName: string | null,
  creatorImage: string | null
): CommunityPost | null {
  const thumbnailUrl = assetUrl(row.thumbnailR2Key);
  if (!thumbnailUrl || !row.thumbnailWidth || !row.thumbnailHeight) return null;
  const previewUrl = row.previewR2Key ? assetUrl(row.previewR2Key) : null;
  /* id 形如 `director:short-film`，slug 是冒号右边那截。 */
  const categorySlug = row.categoryId.slice(row.categoryId.indexOf(':') + 1);
  return {
    id: row.id,
    surface: row.surface as CommunitySurface,
    postKind: row.postKind as CommunityPost['postKind'],
    categoryId: row.categoryId,
    categorySlug,
    contentType: row.contentType === 'image' ? 'image' : 'video',
    title: row.title,
    description: row.description,
    thumbnail: {
      url: thumbnailUrl,
      width: row.thumbnailWidth,
      height: row.thumbnailHeight,
    },
    ...(previewUrl
      ? {
          previewMedia: {
            url: previewUrl,
            width: row.previewWidth ?? row.thumbnailWidth,
            height: row.previewHeight ?? row.thumbnailHeight,
          },
        }
      : {}),
    ...(row.creatorUserId && creatorName
      ? {
          creator: {
            uid: row.creatorUserId,
            displayName: creatorName,
            ...(creatorImage ? { avatarUrl: creatorImage } : {}),
          },
        }
      : {}),
    seed: {
      prompt: row.seedPrompt,
      references: Array.isArray(row.seedReferences) ? row.seedReferences : [],
    },
  };
}
