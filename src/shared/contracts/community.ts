/**
 * 社区 feed 契约（0075）—— Director 首页 Inspirations 与 `/suite/director/feed/*`
 * 两面共用的形状。
 *
 * 面（surface）是这一层的第一维：同一套「品类 + 帖子」既要喂 Director 域的
 * 灵感墙，将来也要喂站内其它域的发现页，两边**只有可见品类与可见帖种不同**，
 * 我们照同一条边界切。
 *
 * 媒体一律走 R2 键 → `assetUrl()` 现拼公开 URL（与 template 表同规矩：库里
 * 不存 URL，换域名不用改数据；禁止热链外站，见 docs/development.md 展示性资源方针）。
 * 契约里出的是**已拼好的 URL**，前端不认识键。
 */

/** 面词表。新增面 = 这里加词 + 下面两张表补一行，读面代码零改动。 */
export const COMMUNITY_SURFACES = ['home', 'director'] as const;
export type CommunitySurface = (typeof COMMUNITY_SURFACES)[number];

/** 帖种：单图 / 单视频 / 一整个 Director 故事。 */
export const COMMUNITY_POST_KINDS = ['image', 'video', 'story'] as const;
export type CommunityPostKind = (typeof COMMUNITY_POST_KINDS)[number];

/**
 * 各面放行的帖种。
 *
 * **多放一档 `video`**，是有意的差别而不是抄漏：故事发布位（把自己的 Director
 * 项目发上灵感墙）还没做，零 story 的话整面 feed 会是空的 —— 空品类会被
 * `publishedPostCount > 0` 的闸整条隐藏，用户看到的是一个没有内容的
 * Inspirations。首批展示位因此由我们已镜像到自己 R2 的视频素材铺满
 * （`source='curated'`），故事发布位上线后两种帖种同池共存，这里不用再改。
 */
export const POST_KINDS_BY_SURFACE: Record<
  CommunitySurface,
  readonly CommunityPostKind[]
> = {
  home: ['image', 'video', 'story'],
  director: ['video', 'story'],
};

/** 一条媒体（缩略图 / 悬停预览）。宽高用于 justified 装箱，缺一不可。 */
export interface CommunityMedia {
  url: string;
  width: number;
  height: number;
}

export interface CommunityCreator {
  uid: string;
  displayName: string;
  avatarUrl?: string;
}

/** 「Direct this」灌进 composer 的种子：提示词 + 参考图。 */
export interface CommunityPostSeed {
  prompt: string;
  references: string[];
}

export interface CommunityPost {
  id: string;
  surface: CommunitySurface;
  postKind: CommunityPostKind;
  categoryId: string;
  categorySlug: string;
  /** 'video' 才挂悬停预览与 `<video>`；'image' 只有缩略图。 */
  contentType: 'image' | 'video';
  title: string;
  description: string;
  thumbnail: CommunityMedia;
  /** 视频帖的悬停预览源；图片帖没有。 */
  previewMedia?: CommunityMedia;
  /** 编辑部选入的展示位没有创作者（不伪造作者，见卡片头注）。 */
  creator?: CommunityCreator;
  seed: CommunityPostSeed;
}

export interface CommunityCategory {
  id: string;
  surface: CommunitySurface;
  slug: string;
  label: string;
  blurb: string;
  /** 胶囊图标键（前端 slug → lucide 图标的映射兜底用）。 */
  iconSlug: string | null;
  sortOrder: number;
  publishedPostCount: number;
}

export interface CommunityPagination {
  hasMore: boolean;
  nextCursor: string | null;
}

export interface CommunityFeedPage {
  data: CommunityPost[];
  pagination: CommunityPagination;
}

export interface CommunityCategoriesResponse {
  data: CommunityCategory[];
}
