/**
 * 只装**两条**绑定(Create Image × GPT Image 2、Create Video × Seedance 2.0)。
 * 不是因为写不动更多,而是因为这一批的目的是把「定义 → 编译 → 产物 → 影子价」
 * 这条链在真名录上跑通:一次上两条,任何一条编不出来都能立刻归因;上二十条,
 * 报告里三十条 warning 谁都读不完。
 *
 * ⚠️ 这份 bundle **不接线到公开的 image / video 装饰表**:上架仍由 registry
 * 投影决定,试点产物在暗处发布(`publication: 'shadow'`)。Task 6/7 才把它
 * 读进 RSC / 工作台。
 */
import type { DefinitionBundle } from '@/shared/contracts/tool-definition';

import { createImageTool, gptImage2Model } from './create-image';
import {
  createVideoTool,
  seedance2Model,
  seedanceFast480,
  seedanceFast720,
  seedanceNormal480,
  seedanceNormal720,
  seedanceNormal1080,
  seedanceNormal4k,
} from './create-video';

export { createImageTool, gptImage2Model } from './create-image';
export {
  PILOT_PRICING_VERSION,
  createVideoTool,
  seedance2Model,
  seedanceFast480,
  seedanceFast720,
  seedanceNormal480,
  seedanceNormal720,
  seedanceNormal1080,
  seedanceNormal4k,
} from './create-video';

/** 产物文件名与 `definitionVersion` 都取这个串 —— 一个版本一套字节。 */
export const PILOT_MANIFEST_VERSION = 'pilot-v1';

export const PILOT_BUNDLE: DefinitionBundle = {
  manifestVersion: PILOT_MANIFEST_VERSION,
  tools: [createImageTool, createVideoTool],
  models: [gptImage2Model, seedance2Model],
  pricingRules: [
    seedanceNormal480,
    seedanceNormal720,
    seedanceNormal1080,
    seedanceNormal4k,
    seedanceFast480,
    seedanceFast720,
  ],
};
