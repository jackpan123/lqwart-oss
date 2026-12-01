/**
 * GET /api/creative-entities/world-shots —— 当前用户全部世界的 shots。
 *
 * `/suite/characters-and-worlds` 一次拉全量(上限见 models/media-asset.ts 的
 * WORLD_SHOTS_MAX),前端按 worldId 归组:世界卡脚注「N shots」+ 最近一张头像、
 * Worlds 档「Show all World Shots」的方格区、点头像开的「{world} Shots (N)」
 * 画廊三处同一份数据。不按 worldId 分端点:五个世界各请求一次,只会让用户看
 * 到五张卡的脚注先后蹦出来。
 *
 * 缓存:itemJson 恒发 no-store —— 刚在 World Cam 拍完回到库页,计数必须是新的。
 */
import { WorldShotList } from '@/shared/contracts/creative-entities';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { listWorldShotAssets } from '@/shared/models/media-asset';
import { getActiveOwner, getSignUser } from '@/shared/models/user';

export async function GET() {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');
    // 当前归属主体(团队工作区第二期):Personal 时 ownerId === user.id,行为不变。
    const owner = (await getActiveOwner()) ?? {
      ownerType: 'user' as const,
      ownerId: user.id,
    };

    const shots = await listWorldShotAssets(user.id, {
      ownerId: owner.ownerId,
    });
    return itemJson(
      WorldShotList.parse({
        shots: shots.map((shot) => ({ worldId: shot.worldId, asset: shot.item })),
      })
    );
  } catch (err) {
    console.error('[api/creative-entities/world-shots] read failed', err);
    return errorJson('internal', 'world shots lookup failed');
  }
}
