/**
 * 品牌库(`brand_kit` / `brand_kit_item`)—— 详情弹层 `Save to Brand Kit`
 * 与 `/brand-kit` 页背后的东西。
 *
 * ## 为什么「存进品牌库」只收 assetId,不收 URL
 *
 * 收 URL 等于让客户端指定服务端要存什么 —— 谁都能把任意外链塞进自己的
 * 品牌库,而这个 URL 之后会被当作站内素材渲染。收 assetId 则先过一遍
 * `visibleAssetWhere`,存不进不属于自己的东西,条目也跟着资产 CASCADE。
 *
 * ## 默认 kit 是懒建的
 *
 * 用户第一次点 `Save to Brand Kit` 时才建 `Brand kit 1`。不在注册时预建:
 * 大部分用户从不打开品牌库,预建等于给每个账号发一行永远不看的数据。
 */
import 'server-only';

import { and, asc, eq, inArray } from 'drizzle-orm';

import { db } from '@/core/db';
import {
  brandKit,
  brandKitItem,
  mediaAsset,
  mediaAssetMeta,
} from '@/config/db/schema';
import type {
  BrandKitItemInput,
  BrandKitSlot,
  BrandKitUpdateInput,
  BrandKitView,
} from '@/shared/contracts/asset-actions';
import { getUuid } from '@/shared/lib/hash';
import { mediaTransformUrl } from '@/shared/lib/media-transform';
import { visibleAssetWhere } from '@/shared/models/media-asset';

const DEFAULT_KIT_NAME = 'Brand kit 1';

function mediaUrl(r2Key: string | null): string | null {
  const base = (process.env.NEXT_PUBLIC_MEDIA_BASE_URL ?? '').replace(
    /\/$/,
    ''
  );
  if (!base || !r2Key) return null;
  return `${base}/${r2Key.replace(/^\//, '')}`;
}

interface KitItemRow {
  id: string;
  kitId: string;
  slot: string;
  url: string | null;
  value: string | null;
  label: string | null;
  assetId: string | null;
  thumbR2Key: string | null;
  r2Key: string | null;
}

/** 用户的全部 kit(含条目)。没有 kit 时回空数组 —— 页面照常渲染空态。 */
export async function listBrandKits(userId: string): Promise<BrandKitView[]> {
  const kits = (await db()
    .select({
      id: brandKit.id,
      name: brandKit.name,
      description: brandKit.description,
      coverUrl: brandKit.coverUrl,
    })
    .from(brandKit)
    .where(eq(brandKit.userId, userId))
    .orderBy(asc(brandKit.createdAt))) as {
    id: string;
    name: string;
    description: string | null;
    coverUrl: string | null;
  }[];

  if (kits.length === 0) return [];

  const items = (await db()
    .select({
      id: brandKitItem.id,
      kitId: brandKitItem.kitId,
      slot: brandKitItem.slot,
      url: brandKitItem.url,
      value: brandKitItem.value,
      label: brandKitItem.label,
      assetId: brandKitItem.assetId,
      thumbR2Key: mediaAssetMeta.thumbR2Key,
      r2Key: mediaAsset.r2Key,
    })
    .from(brandKitItem)
    .leftJoin(mediaAsset, eq(mediaAsset.id, brandKitItem.assetId))
    .leftJoin(mediaAssetMeta, eq(mediaAssetMeta.assetId, brandKitItem.assetId))
    .where(eq(brandKitItem.userId, userId))
    .orderBy(asc(brandKitItem.createdAt))) as KitItemRow[];

  return kits.map((kit) => ({
    id: kit.id,
    name: kit.name,
    description: kit.description,
    coverUrl: kit.coverUrl,
    items: items
      .filter((item) => item.kitId === kit.id)
      .map((item) => ({
        id: item.id,
        slot: item.slot as BrandKitSlot,
        // 指向真资产的条目每次都从资产现址算 URL,不吃 item.url 那份快照:
        // 资产换了缩略图,品牌库里跟着换,不会留一张过期的图。
        url: item.assetId
          ? (mediaUrl(item.thumbR2Key) ??
            mediaTransformUrl(mediaUrl(item.r2Key)) ??
            mediaUrl(item.r2Key))
          : item.url,
        value: item.value,
        label: item.label,
        assetId: item.assetId,
      })),
  }));
}

/** 拿到(或懒建)用户的默认 kit id。 */
async function ensureDefaultKit(userId: string): Promise<string> {
  const [existing] = await db()
    .select({ id: brandKit.id })
    .from(brandKit)
    .where(eq(brandKit.userId, userId))
    .orderBy(asc(brandKit.createdAt))
    .limit(1);
  if (existing) return existing.id;

  const id = `kit_${getUuid()}`;
  await db()
    .insert(brandKit)
    .values({ id, userId, name: DEFAULT_KIT_NAME });
  return id;
}

/**
 * 把一张资产存进品牌库。
 *
 * 幂等:同一张资产在同一个 kit 里只有一行(唯一索引 + `DO NOTHING`),
 * 重复点不会堆出一排一模一样的格子,也不报错 —— 用户的意图「让它在库里」
 * 已经成立了。
 *
 * 返回 `null` = 资产不可见(越权/不存在),路由翻 404;`'not_image'` = 非图片资产,路由翻 validation。
 */
export async function saveAssetToBrandKit(
  userId: string,
  assetId: string,
  /** `ownerId` = 当前归属主体(团队工作区第二期):只换资产可见性判据;kit 仍按人。 */
  opts: { slot?: BrandKitSlot; kitId?: string; ownerId?: string } = {}
): Promise<{ kitId: string } | null | 'not_image'> {
  const [asset] = await db()
    .select({ id: mediaAsset.id, contentType: mediaAsset.contentType })
    .from(mediaAsset)
    .where(
      and(
        visibleAssetWhere(userId, { ownerId: opts.ownerId }),
        eq(mediaAsset.id, assetId)
      )
    )
    .limit(1);
  if (!asset) return null;
  // Brand Kit 条目是图片槽(还会被 Create Video 当参考图下发),视频/音频/3D 存进去只会是破图。
  if (!asset.contentType.startsWith('image/')) return 'not_image';

  let kitId = opts.kitId;
  if (kitId) {
    // 显式指定的 kit 必须是自己的 —— 否则退化到默认 kit 而不是报错:
    // 用户的意图是「存起来」,不该因为一个陈旧的 kitId 就整个失败。
    const [owned] = await db()
      .select({ id: brandKit.id })
      .from(brandKit)
      .where(and(eq(brandKit.id, kitId), eq(brandKit.userId, userId)))
      .limit(1);
    if (!owned) kitId = undefined;
  }
  kitId ??= await ensureDefaultKit(userId);

  await db()
    .insert(brandKitItem)
    .values({
      id: `bki_${getUuid()}`,
      kitId,
      userId,
      slot: opts.slot ?? 'image',
      assetId,
    })
    .onConflictDoNothing();

  return { kitId };
}

/* ------------------------------------------------------------------ */
/* kit 与条目的写面(2026-08-17 —— 页面此前只读不写)                   */
/* ------------------------------------------------------------------ */

/** 该 kit 是不是这个用户的。写操作一律先过这关,不然就是越权改别人的库。 */
async function ownsKit(userId: string, kitId: string): Promise<boolean> {
  const [row] = await db()
    .select({ id: brandKit.id })
    .from(brandKit)
    .where(and(eq(brandKit.id, kitId), eq(brandKit.userId, userId)))
    .limit(1);
  return Boolean(row);
}

export async function createBrandKit(
  userId: string,
  input: { name: string; description?: string; coverUrl?: string }
): Promise<{ id: string }> {
  const id = `kit_${getUuid()}`;
  await db()
    .insert(brandKit)
    .values({
      id,
      userId,
      name: input.name,
      ...(input.description ? { description: input.description } : {}),
      ...(input.coverUrl ? { coverUrl: input.coverUrl } : {}),
    });
  return { id };
}

/**
 * 三个字段都可以单独给;`null` 是「清空」,`undefined` 是「不动」——
 * 把两者合并成一个会让「删掉描述」变成不可能表达的操作。
 */
export async function updateBrandKit(
  userId: string,
  kitId: string,
  input: BrandKitUpdateInput
): Promise<boolean> {
  if (!(await ownsKit(userId, kitId))) return false;

  const patch: Record<string, string | null> = {};
  if (input.name !== undefined) patch.name = input.name;
  if (input.description !== undefined) patch.description = input.description;
  if (input.coverUrl !== undefined) patch.coverUrl = input.coverUrl;
  if (Object.keys(patch).length === 0) return true;

  await db().update(brandKit).set(patch).where(eq(brandKit.id, kitId));
  return true;
}

/** 删掉一个 kit。条目走复合外键 CASCADE,不用手删。 */
export async function deleteBrandKit(
  userId: string,
  kitId: string
): Promise<boolean> {
  if (!(await ownsKit(userId, kitId))) return false;
  await db()
    .delete(brandKit)
    .where(and(eq(brandKit.id, kitId), eq(brandKit.userId, userId)));
  return true;
}

/**
 * 往 kit 里加一批条目(六个 `Add …` 槽位的落点)。
 *
 * 两种来源在这里合流:
 * - `assetId` —— 图片类。先过 `visibleAssetWhere` 再写,存不进不属于自己的
 *   东西;查不到的那条**跳过而不是整批失败**(同 saveAssetToBrandKit 的取舍:
 *   用户一次选了十张,一张越界不该把另外九张也毙掉)。
 * - `value` —— 颜色 hex / 字体名 / 规则正文。没有资产可指,值就是它本身。
 *
 * 幂等只保图片类(唯一索引在 `kit_id + asset_id` 上):同一个颜色加两次是
 * 用户自己的选择,不该被默默吞掉。
 *
 * 返回真正写进去的条数 —— UI 拿它决定 toast 说几张。
 */
export async function addBrandKitItems(
  userId: string,
  items: BrandKitItemInput[],
  /** `ownerId` = 当前归属主体(团队工作区第二期):只换资产可见性判据;kit 仍按人。 */
  opts: { kitId?: string; ownerId?: string } = {}
): Promise<{ kitId: string; added: number }> {
  let kitId = opts.kitId;
  if (kitId && !(await ownsKit(userId, kitId))) kitId = undefined;
  kitId ??= await ensureDefaultKit(userId);

  // 一次查完全部 assetId 的可见性,别在循环里逐条打库。
  const assetIds = items
    .map((item) => item.assetId)
    .filter((id): id is string => Boolean(id));
  const visible = new Set<string>();
  if (assetIds.length > 0) {
    const rows = (await db()
      .select({ id: mediaAsset.id, contentType: mediaAsset.contentType })
      .from(mediaAsset)
      .where(
        and(
          visibleAssetWhere(userId, { ownerId: opts.ownerId }),
          inArray(mediaAsset.id, assetIds)
        )
      )) as { id: string; contentType: string }[];
    // 只放行图片;被拒的落在「跳过」里,不整批失败。
    for (const row of rows) {
      if (row.contentType.startsWith('image/')) visible.add(row.id);
    }
  }

  const values = items
    .filter((item) => !item.assetId || visible.has(item.assetId))
    .map((item) => ({
      id: `bki_${getUuid()}`,
      kitId: kitId as string,
      userId,
      slot: item.slot,
      ...(item.assetId ? { assetId: item.assetId } : {}),
      ...(item.value ? { value: item.value } : {}),
      ...(item.label ? { label: item.label } : {}),
    }));

  if (values.length === 0) return { kitId, added: 0 };

  const written = await db()
    .insert(brandKitItem)
    .values(values)
    .onConflictDoNothing()
    .returning({ id: brandKitItem.id });

  return { kitId, added: written.length };
}

export async function deleteBrandKitItem(
  userId: string,
  itemId: string
): Promise<boolean> {
  const deleted = await db()
    .delete(brandKitItem)
    .where(and(eq(brandKitItem.id, itemId), eq(brandKitItem.userId, userId)))
    .returning({ id: brandKitItem.id });
  return deleted.length > 0;
}
