/**
 * PATCH / DELETE /api/brand-kit/kits/{id} —— 改一个 kit 的信息、或删掉它。
 *
 * 不是自己的 kit 一律 404(不是 403 —— 别让人拿状态码去枚举别人有几个库)。
 */
import {
  BrandKitUpdateInput,
  BrandKitView,
} from '@/shared/contracts/asset-actions';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import {
  deleteBrandKit,
  listBrandKits,
  updateBrandKit,
} from '@/shared/models/brand-kit';
import { getSignUser } from '@/shared/models/user';
import { z } from 'zod';

const KitsEnvelope = z.object({ kits: z.array(BrandKitView) });

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');

    const { id } = await params;
    const parsed = BrandKitUpdateInput.safeParse(await request.json());
    if (!parsed.success) return errorJson('validation', 'invalid brand kit');

    const ok = await updateBrandKit(user.id, id, parsed.data);
    if (!ok) return errorJson('not_found', 'brand kit not found');

    return itemJson(KitsEnvelope.parse({ kits: await listBrandKits(user.id) }));
  } catch (err) {
    console.error('[api/brand-kit/kits] update failed', err);
    return errorJson('internal', 'brand kit update failed');
  }
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');

    const { id } = await params;
    const ok = await deleteBrandKit(user.id, id);
    if (!ok) return errorJson('not_found', 'brand kit not found');

    return itemJson(KitsEnvelope.parse({ kits: await listBrandKits(user.id) }));
  } catch (err) {
    console.error('[api/brand-kit/kits] delete failed', err);
    return errorJson('internal', 'brand kit delete failed');
  }
}
