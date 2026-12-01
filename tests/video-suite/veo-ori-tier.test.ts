// @vitest-environment jsdom
/**
 * Agent Ori 聊天里的 Veo 3.1 提案(LQW-74):多档 Mode 卡的影子档落父条 + 那一档;
 * 直接打主条(Quality)时要把 Mode 卡拨到 quality —— 面板默认档是 Lite,不拨的话
 * 「改设置」会静默把提案换成另一档的引擎与价。两档卡(proTier)的映射不变。
 */
import { describe, expect, it } from 'vitest';

import {
  proTierInput,
  resolveInitialModel,
} from '@/shared/blocks/ori/ori-settings-panels';

const supply = [
  { slug: 'wan-3.0', pro: { slug: 'wan-3.0-prime' } },
  {
    slug: 'veo-3.1',
    modeTiers: [
      { value: 'lite', slug: 'veo-3.1-lite' },
      { value: 'fast', slug: 'veo-3.1-fast' },
      { value: 'quality' },
    ],
    tiers: [
      { value: 'lite', slug: 'veo-3.1-lite' },
      { value: 'fast', slug: 'veo-3.1-fast' },
    ],
  },
];

describe('Ori 提案 → Veo 3.1 的 Mode 档', () => {
  it('影子档 → 父条 + 档值;主条 → quality;两档卡照旧', () => {
    expect(
      resolveInitialModel(
        { formId: 'create-video:veo-3.1-lite', model: 'veo-3.1-lite' },
        supply
      )
    ).toEqual({ slug: 'veo-3.1', proTier: false, tier: 'lite' });
    expect(
      resolveInitialModel(
        { formId: 'create-video:veo-3.1-fast', model: 'veo-3.1-fast' },
        supply
      )
    ).toEqual({ slug: 'veo-3.1', proTier: false, tier: 'fast' });
    expect(
      resolveInitialModel(
        { formId: 'create-video:veo-3.1', model: 'veo-3.1' },
        supply
      )
    ).toEqual({ slug: 'veo-3.1', proTier: false, tier: 'quality' });
    expect(
      resolveInitialModel(
        { formId: 'create-video:wan-3.0-prime', model: 'wan-3.0-prime' },
        supply
      )
    ).toEqual({ slug: 'wan-3.0', proTier: true });
  });

  it('proTierInput 按档写 toolParams.videoMode,缺省仍是 pro,其它键保留', () => {
    expect(
      proTierInput({ prompt: 'x', toolParams: { keep: 1 } }, 'fast')
    ).toEqual({ prompt: 'x', toolParams: { keep: 1, videoMode: 'fast' } });
    expect(proTierInput({ prompt: 'x' })).toEqual({
      prompt: 'x',
      toolParams: { videoMode: 'pro' },
    });
  });
});
