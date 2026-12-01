/**
 * 分享可见性的读写面(`asset_share`)。
 *
 * ## 一、关掉分享不删行
 *
 * `visibility='off'` 而不是 DELETE:slug 因此对同一张资产恒定,用户关掉再
 * 打开还是同一个链接 —— 这正是「先关一下、想想、再打开」的预期。要让已发
 * 出的链接永久作废,删资产。
 *
 * ## 二、slug 不是 asset id
 *
 * 内部 id 出现在公开 URL 上等于把「这个库里还有哪些 id」的枚举面送出去。
 * slug 是独立的随机段,与 asset id 之间没有可推导关系。
 *
 * 建分享,就是拿别人也看得见的公共行去开一个署自己名的公开页。可见性判据
 * `visibleAssetWhere` —— 这是本文件与其它资产写面唯一的判据差异,别顺手统一。
 */
import 'server-only';

import { and, eq } from 'drizzle-orm';

import { db } from '@/core/db';
import { assetShare, mediaAsset, mediaAssetMeta } from '@/config/db/schema';
import { mediaTransformUrl } from '@/shared/lib/media-transform';
import type {
  AssetShareState,
  ShareVisibility,
} from '@/shared/contracts/asset-actions';

/** 公开链接段长度。22 位 base62 ≈ 131 bit,碰撞与爆破面都可以忽略。 */
const SLUG_LENGTH = 22;
const SLUG_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

/**
 * slug 走 CSPRNG,**不复用** `lib/hash.ts` 的 `getNonceStr` —— 那个是
 * `Math.random()`,输出可由若干样本反推。这条串是「知道它就能看到这张图」的
 * 唯一凭据,可预测等于没有凭据。
 */
function randomSlug(): string {
  const bytes = new Uint8Array(SLUG_LENGTH);
  crypto.getRandomValues(bytes);
  let out = '';
  for (const byte of bytes) out += SLUG_ALPHABET[byte % SLUG_ALPHABET.length];
  return out;
}

/** `/share/{slug}` —— 站内相对路径,由调用方按需拼绝对域名。 */
export function sharePath(slug: string): string {
  return `/share/${slug}`;
}

/**
 * 顺带排掉已下架/已删的行(state 必须是 STORED)。
 */
function ownedAssetWhere(userId: string, assetId: string) {
  return and(
    eq(mediaAsset.id, assetId),
    eq(mediaAsset.ownerId, userId),
    eq(mediaAsset.state, 'STORED')
  );
}

async function assetIsOwnedBy(
  userId: string,
  assetId: string
): Promise<boolean> {
  const rows = await db()
    .select({ id: mediaAsset.id })
    .from(mediaAsset)
    .where(ownedAssetWhere(userId, assetId))
    .limit(1);
  return rows.length > 0;
}

/**
 * 当前分享态。没有行 = 从没分享过 = `off`(与显式关掉在读面上同形,这是
 * 对的:用户问的是「现在公开吗」)。越权/不存在回 `null`,路由翻 404。
 */
export async function getAssetShare(
  userId: string,
  assetId: string
): Promise<AssetShareState | null> {
  if (!(await assetIsOwnedBy(userId, assetId))) return null;

  const [row] = await db()
    .select({ visibility: assetShare.visibility, slug: assetShare.slug })
    .from(assetShare)
    .where(eq(assetShare.assetId, assetId))
    .limit(1);

  if (!row || row.visibility === 'off') {
    return { visibility: 'off', url: null };
  }
  return {
    visibility: row.visibility as ShareVisibility,
    url: sharePath(row.slug),
  };
}

/**
 * 设置可见性(建行或改行)。返回新的分享态;越权/不存在回 `null`。
 *
 * 建行与改行走同一条 upsert:`ON CONFLICT (asset_id) DO UPDATE SET
 * visibility=…` —— slug 只在插入时生成,冲突分支**不碰它**,这就是头注 §一
 * 那条「链接恒定」的实现处。
 */
export async function setAssetShare(
  userId: string,
  assetId: string,
  visibility: ShareVisibility
): Promise<AssetShareState | null> {
  if (!(await assetIsOwnedBy(userId, assetId))) return null;

  const [row] = await db()
    .insert(assetShare)
    .values({
      assetId,
      userId,
      visibility,
      slug: randomSlug(),
    })
    .onConflictDoUpdate({
      target: assetShare.assetId,
      set: { visibility, updatedAt: new Date() },
    })
    .returning({ slug: assetShare.slug });

  return {
    visibility,
    url: visibility === 'off' ? null : sharePath(row.slug),
  };
}

/** 公开分享页要的那一份内容。私有/不存在一律 `null`(同形,不给探针留缝)。 */
export interface SharedAssetView {
  /** 媒体基址没配时为 null —— 页面据此退化成占位,绝不渲染必然 404 的 <img>。 */
  url: string | null;
  thumbUrl: string | null;
  contentType: string;
  width: number | null;
  height: number | null;
  prompt: string | null;
  /** `generation` 档下恒为 null:那一档只公开图与 prompt。 */
  modelSlug: string | null;
  createdAt: number;
}

export async function getSharedAsset(
  slug: string
): Promise<SharedAssetView | null> {
  const [row] = await db()
    .select({
      visibility: assetShare.visibility,
      r2Key: mediaAsset.r2Key,
      contentType: mediaAsset.contentType,
      width: mediaAsset.width,
      height: mediaAsset.height,
      state: mediaAsset.state,
      thumbR2Key: mediaAssetMeta.thumbR2Key,
      prompt: mediaAssetMeta.prompt,
      modelSlug: mediaAssetMeta.modelSlug,
      createdAt: mediaAsset.createdAt,
    })
    .from(assetShare)
    .innerJoin(mediaAsset, eq(mediaAsset.id, assetShare.assetId))
    .leftJoin(mediaAssetMeta, eq(mediaAssetMeta.assetId, assetShare.assetId))
    .where(eq(assetShare.slug, slug))
    .limit(1);

  // 关掉的分享、下架的资产,与「slug 不存在」在这里必须同形。
  if (!row || row.visibility === 'off' || row.state !== 'STORED') return null;

  const url = mediaUrl(row.r2Key);
  return {
    // 大图恒走原件 —— 分享页那张 <img> 是成品展示位,不能给变换过的。
    url,
    thumbUrl: mediaUrl(row.thumbR2Key) ?? mediaTransformUrl(url),
    contentType: row.contentType,
    width: row.width,
    height: row.height,
    prompt: row.prompt,
    // `generation` 档只给图与 prompt —— 模型是生成参数,不在这一档里。
    modelSlug: row.visibility === 'details' ? row.modelSlug : null,
    createdAt: row.createdAt.getTime(),
  };
}

/**
 * (含「缺配置回 null 而不是拼一个必然 404 的串」这一条);那边是 client
 * 侧的同一条规则,本文件是 server 侧,两边各留一份而不是互相 import ——
 * 它只有一行,而跨 client/server 边界 import 会把整棵 client 树拖进来。
 */
function mediaUrl(r2Key: string | null): string | null {
  const base = (process.env.NEXT_PUBLIC_MEDIA_BASE_URL ?? '').replace(
    /\/$/,
    ''
  );
  if (!base || !r2Key) return null;
  return `${base}/${r2Key.replace(/^\//, '')}`;
}
