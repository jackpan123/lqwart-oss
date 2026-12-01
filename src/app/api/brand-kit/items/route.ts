/**
 * POST /api/brand-kit/items —— 往品牌库里加一批条目。
 *
 * 六个 `Add …` 槽位共用这一条:图片类(logo / image / style)给 `assetId`
 * (先经 `/api/assets/upload` 落进资产库拿到 id),值类(color / font / rule)
 * 直接给 `value`。**不收 url** —— 与 `POST /api/brand-kit` 同一条纪律,
 * 收 URL 等于让客户端指定服务端存什么。
 *
 * 部分成功回 200:一次选十张、其中一张越界,不该把另外九张也毙掉。写进去
 * 几条在 `added` 里,UI 据此说话。
 */
import {
  BrandKitItemsCreateInput,
  BrandKitView,
} from '@/shared/contracts/asset-actions';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { addBrandKitItems, listBrandKits } from '@/shared/models/brand-kit';
import { getActiveOwner, getSignUser } from '@/shared/models/user';
import { z } from 'zod';

const AddedEnvelope = z.object({
  kitId: z.string(),
  added: z.number(),
  kits: z.array(BrandKitView),
});

export async function POST(request: Request) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');
    // 当前归属主体(团队工作区第二期):只换资产可见性判据,kit 仍按人。
    const owner = (await getActiveOwner()) ?? {
      ownerType: 'user' as const,
      ownerId: user.id,
    };

    const parsed = BrandKitItemsCreateInput.safeParse(await request.json());
    if (!parsed.success) return errorJson('validation', 'invalid items');

    const { kitId, added } = await addBrandKitItems(
      user.id,
      parsed.data.items,
      {
        ...(parsed.data.kitId ? { kitId: parsed.data.kitId } : {}),
        ownerId: owner.ownerId,
      }
    );

    return itemJson(
      AddedEnvelope.parse({ kitId, added, kits: await listBrandKits(user.id) })
    );
  } catch (err) {
    console.error('[api/brand-kit/items] create failed', err);
    return errorJson('internal', 'brand kit items failed');
  }
}
