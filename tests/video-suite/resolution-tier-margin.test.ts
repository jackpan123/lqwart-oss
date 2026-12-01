/**
 * 分辨率档位的**保钱哨兵**(2026-09-04 立)。
 *
 * 起因:`model_price` 是 `(model, credits, unit, unit_cost_usd_est, effective_at)` ——
 * **没有分辨率维度**。对 `unit='second'` 的视频模型我们收一个固定每秒价,而供应商
 * (至少 fal)是**按分辨率分档**的。于是「往 `video-decor` 的 `resolutions` 里加一档」
 * 这个看起来纯 UI 的动作,可以直接把一档做成负毛利 —— 而且没有任何一层会喊:
 * 结算只看 `credits × billableSeconds`,`input.resolution` 全程不参与计价。
 *
 * 2026-09-04 逐条核过一遍(fal 模型页 `pricingInfoOverride` 原话 + queue OpenAPI 的
 * 档位枚举,价格段与端点是**对上 modelUrl** 取的 —— 同一张页面嵌了一个模型族的多套价,
 * 不对上就会张冠李戴,我第一次就把 fast 变体的价读成了主档的)。
 * 2026-09-04 唯一一条负毛利是 `seedance-2.0` 的 `4k`,当时从档位表摘掉;2026-09-09 迁移 0084 给
 * seedance 家族按档定价(0074 / 0082 的 variant 机制),4k 按自己的成本定 2299 分·秒后放回 ——
 * 这条用例改成钉「每一档按自己的价算毛利都 ≥ 75%」,哪一档的价被改坏了就当场红。
 *
 * 口径(别用错分母:`unit_cost_usd_est` 是**成本估算**不是收入):
 *   收入/秒 = credits_per_second × $0.0028286   ← 1 分的面额,迁移 0052 头注
 *   毛利     = 1 - 供应商成本 / 收入
 *   地板     = 75%(0049 头注 owner 拍板)
 */
import { describe, expect, it } from 'vitest';

import { VIDEO_MODEL_DECOR } from '@/shared/blocks/image-suite/video-decor';
import { defaultResolutionOf } from '@/shared/models/video-resolution';

/** 1 分 = $0.0028286(迁移 0052 面额批)。 */
const CREDIT_USD = 0.0028286;

/**
 * fal 对 seedance-2.0 主档的计价(2026-09-04 取自
 * `https://fal.ai/models/bytedance/seedance-2.0/text-to-video`,按 modelUrl 对上
 * `fal.run/bytedance/seedance-2.0/text-to-video` 那一段):
 * tokens = (高 × 宽 × 时长 × 24) / 1024;$0.014/1000 tokens(480p/720p/1080p)、
 * $0.008/1000(4k)。
 */
const SEEDANCE_20_TOKEN_USD = { standard: 0.014 / 1000, fourK: 0.008 / 1000 };

const FRAME = {
  '480p': [854, 480],
  '720p': [1280, 720],
  '1080p': [1920, 1080],
  '4k': [3840, 2160],
} as const;

/** 迁移 0084 的 `pv84-seedance-2.0-*`:每档各一价(720p 与 0052 的 460 同数)。 */
const SEEDANCE_20_CREDITS_PER_SECOND = {
  '480p': 213,
  '720p': 460,
  '1080p': 1008,
  '4k': 2299,
} as const;

function seedance20CostPerSecond(tier: keyof typeof FRAME): number {
  const [width, height] = FRAME[tier];
  const tokens = (width * height * 1 * 24) / 1024;
  const rate =
    tier === '4k'
      ? SEEDANCE_20_TOKEN_USD.fourK
      : SEEDANCE_20_TOKEN_USD.standard;
  return tokens * rate;
}

describe('分辨率档位不许把毛利做成负数', () => {
  it('token 公式能复算出 fal 自己贴的每秒价(证明公式没抄错)', () => {
    // 页面原话:720p $0.3034/秒、1080p $0.682/秒。
    expect(seedance20CostPerSecond('720p')).toBeCloseTo(0.3034, 2);
    expect(seedance20CostPerSecond('1080p')).toBeCloseTo(0.682, 2);
  });

  it('seedance-2.0 四档各按自己的价算毛利都 ≥ 75%(0084),4k 按 2299 放回档位表', () => {
    for (const tier of ['480p', '720p', '1080p', '4k'] as const) {
      const revenue = SEEDANCE_20_CREDITS_PER_SECOND[tier] * CREDIT_USD;
      const cost = seedance20CostPerSecond(tier);
      const margin = 1 - cost / revenue;
      expect(margin, tier).toBeGreaterThanOrEqual(0.75);
    }
    // 单价 460 摊到 4k 上仍是负毛利 —— 这就是为什么必须分档而不是抬单价。
    expect(
      1 - seedance20CostPerSecond('4k') / (460 * CREDIT_USD)
    ).toBeLessThan(0);

    const tiers = VIDEO_MODEL_DECOR['seedance-2.0']?.resolutions ?? [];
    expect([...tiers].sort()).toEqual(['1080p', '480p', '4k', '720p']);
    // decor.resolutionDefault(消费方走 defaultResolutionOf),不再是「首项即默认」。
    expect(tiers).toEqual(['480p', '720p', '1080p', '4k']);
    expect(
      defaultResolutionOf(tiers, VIDEO_MODEL_DECOR['seedance-2.0']?.resolutionDefault)
    ).toBe('720p');
  });

  it('seedance-2.5 只到 720p —— 1080p 是 2.46 倍价,加档会破 75% 地板', () => {
    /* 账目;这里只钉「没被加回来」。 */
    const tiers = VIDEO_MODEL_DECOR['seedance-2.5']?.resolutions ?? [];
    expect([...tiers].sort()).toEqual(['480p', '720p']);
  });
});
