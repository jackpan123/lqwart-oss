/**
 * GET / POST /api/brand-kit —— 品牌库读面与「存进品牌库」。
 *
 * GET  用户的全部 kit(含条目),`/brand-kit` 页与详情弹层共用。
 * POST { assetId, slot?, kitId? } 把一张资产存进去。**只收 assetId 不收 URL**
 *      (见 models/brand-kit.ts 头注):收 URL 等于让客户端指定服务端存什么。
 *
 * 幂等:同一张资产在同一个 kit 里只有一行,重复点不报错也不堆重复格子。
 */
import { z } from 'zod';

import {
  BrandKitSaveInput,
  BrandKitView,
} from '@/shared/contracts/asset-actions';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { listBrandKits, saveAssetToBrandKit } from '@/shared/models/brand-kit';
import { getActiveOwner, getSignUser } from '@/shared/models/user';

const KitsEnvelope = z.object({ kits: z.array(BrandKitView) });

export async function GET() {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');

    return itemJson(KitsEnvelope.parse({ kits: await listBrandKits(user.id) }));
  } catch (err) {
    console.error('[api/brand-kit] read failed', err);
    return errorJson('internal', 'brand kit lookup failed');
  }
}

export async function POST(request: Request) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');
    // 当前归属主体(团队工作区第二期):只换资产可见性判据,kit 仍按人。
    const owner = (await getActiveOwner()) ?? {
      ownerType: 'user' as const,
      ownerId: user.id,
    };

    const parsed = BrandKitSaveInput.safeParse(await request.json());
    if (!parsed.success) return errorJson('validation', 'invalid asset id');

    const saved = await saveAssetToBrandKit(user.id, parsed.data.assetId, {
      ...(parsed.data.slot ? { slot: parsed.data.slot } : {}),
      ...(parsed.data.kitId ? { kitId: parsed.data.kitId } : {}),
      ownerId: owner.ownerId,
    });
    if (!saved) return errorJson('not_found', 'asset not found');
    if (saved === 'not_image')
      return errorJson('validation', 'only images can be saved to brand kit');

    return itemJson(saved);
  } catch (err) {
    console.error('[api/brand-kit] save failed', err);
    return errorJson('internal', 'brand kit save failed');
  }
}
