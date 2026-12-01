/**
 * World 三面模型的 registry 投影(服务端页共用)。
 * 价签与内核实扣同源;某面缺模型 = null,前端把对应按钮闸死。
 */
import 'server-only';

import {
  WORLD_SHOT_CAST_CAPABILITY,
  WORLD_TOOL_CAPABILITIES,
} from '@/config/tools/world-forms';
import { fetchWorldToolModels } from '@/shared/models/world-catalog';

import type { WorldSuiteModels } from './data';

export async function loadWorldSuiteModels(): Promise<WorldSuiteModels> {
  const models = await fetchWorldToolModels(WORLD_TOOL_CAPABILITIES);
  const pick = (capability: string) => {
    const hit = models.get(capability);
    return hit ? { slug: hit.slug, credits: hit.credits } : null;
  };
  return {
    pano: pick('world.pano'),
    scene: pick('world.scene'),
    shot: pick('world.shot'),
    // Take Shot 2× 档(迁移 0070 的影子行);价签与提交同读这份投影。
    shotCast: pick(WORLD_SHOT_CAST_CAPABILITY),
  };
}
