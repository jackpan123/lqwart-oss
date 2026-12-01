/**
 * 世界 shots 的客户端读面 + 归组(零 DOM,纯函数可测)。
 *
 * 数据来自 `GET /api/creative-entities/world-shots`(全量,服务端已按时间倒序);
 * 三个消费点(世界卡脚注、World shots 区、画廊)都从同一个 Map 取,计数与
 * 头像永远一致。
 */
import {
  WorldShotList,
  type WorldShot,
} from '@/shared/contracts/creative-entities';
import { itemEnvelope } from '@/shared/contracts/http-envelope';

const ShotsEnvelope = itemEnvelope(WorldShotList);

export async function fetchWorldShots(): Promise<WorldShot[]> {
  try {
    const res = await fetch('/api/creative-entities/world-shots', {
      cache: 'no-store',
    });
    const parsed = ShotsEnvelope.safeParse(await res.json());
    return parsed.success ? parsed.data.data.shots : [];
  } catch {
    return [];
  }
}

export type ShotsByWorld = Map<string, WorldShot[]>;

/** 按 worldId 归组,组内保持入参顺序(服务端给的是新→旧)。 */
export function groupShotsByWorld(shots: readonly WorldShot[]): ShotsByWorld {
  const map: ShotsByWorld = new Map();
  for (const shot of shots) {
    const bucket = map.get(shot.worldId);
    if (bucket) bucket.push(shot);
    else map.set(shot.worldId, [shot]);
  }
  return map;
}

export function shotCountLabel(count: number): string {
  return `${count} ${count === 1 ? 'shot' : 'shots'}`;
}

/**
 * shot 的写面 = 资产库同一条批量端点(`POST /api/assets/batch`):删除是按用户
 * 软隐藏(wire 名 `hide`),收藏是 `favorite`。不另起端点 —— 它们就是资产。
 */
export async function postAssetBatch(body: {
  action: 'hide' | 'favorite';
  assetIds: string[];
  value: boolean;
}): Promise<boolean> {
  try {
    const res = await fetch('/api/assets/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return res.ok;
  } catch {
    return false;
  }
}
