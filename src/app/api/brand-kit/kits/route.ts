/**
 * 读面仍在 `GET /api/brand-kit`(那条一次返回全部 kit 含条目,页面只需要一发
 * 请求)。这里只管建;改名与删除在 `kits/[id]`。
 */
import {
  BrandKitCreateInput,
  BrandKitView,
} from '@/shared/contracts/asset-actions';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { createBrandKit, listBrandKits } from '@/shared/models/brand-kit';
import { getSignUser } from '@/shared/models/user';
import { z } from 'zod';

const CreatedEnvelope = z.object({
  kitId: z.string(),
  kits: z.array(BrandKitView),
});

export async function POST(request: Request) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');

    const parsed = BrandKitCreateInput.safeParse(await request.json());
    if (!parsed.success) return errorJson('validation', 'invalid brand kit');

    const { id } = await createBrandKit(user.id, parsed.data);

    /*
     * 建完顺手把全量列表带回去 —— 前端拿到就能直接换 state,不用「建完再
     * GET 一次」那一发往返(左栏要立刻出现新 kit 并选中它)。
     */
    return itemJson(
      CreatedEnvelope.parse({
        kitId: id,
        kits: await listBrandKits(user.id),
      })
    );
  } catch (err) {
    console.error('[api/brand-kit/kits] create failed', err);
    return errorJson('internal', 'brand kit create failed');
  }
}
