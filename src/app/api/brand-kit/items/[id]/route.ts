/**
 * DELETE /api/brand-kit/items/{id} —— 从品牌库里拿掉一个条目。
 *
 * 只删 `brand_kit_item` 那一行,不碰它指向的资产:用户是「不想让它在品牌库
 * 里」,不是「把这张图从我的库里删掉」。
 */
import { BrandKitView } from '@/shared/contracts/asset-actions';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { deleteBrandKitItem, listBrandKits } from '@/shared/models/brand-kit';
import { getSignUser } from '@/shared/models/user';
import { z } from 'zod';

const KitsEnvelope = z.object({ kits: z.array(BrandKitView) });

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');

    const { id } = await params;
    const ok = await deleteBrandKitItem(user.id, id);
    if (!ok) return errorJson('not_found', 'item not found');

    return itemJson(KitsEnvelope.parse({ kits: await listBrandKits(user.id) }));
  } catch (err) {
    console.error('[api/brand-kit/items] delete failed', err);
    return errorJson('internal', 'brand kit item delete failed');
  }
}
