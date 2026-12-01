/**
 * 分辨率分档的**覆盖哨兵**(2026-09-15,迁移 0098 起)。
 *
 * 装饰表(`VIDEO_MODEL_DECOR`)里声明了 >1 档分辨率的按秒视频模型,`model_price` 必须
 * 每一档都有自己的 variant 行(0074 机制),且每档按自己的成本估算算毛利都 ≥ 75%
 * (收入 = 积分 × $0.0028286;成本 = unit_cost_usd_est)。
 *
 * 为什么钉在真迁移链上:「往 decor 的 resolutions 里加一档」看起来是纯 UI 动作,却会
 * 让一档落到 fail-closed 的最贵行(多收)或旧的不分档行(少收、破线)—— 没有任何一层
 * 会喊。这里让它当场红:加档必须同时来一条带成本的价行。
 */
import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';

import * as schema from '@/config/db/schema.postgres';
import {
  EDIT_VIDEO_MODEL_DECOR,
  VIDEO_MODEL_DECOR,
} from '@/shared/blocks/image-suite/video-decor';
import { newestPriceByVariant } from '@/shared/models/price-variant';

import { createKernelTestDb } from './helpers';

const CREDIT_USD = 0.0028286;
const FLOOR = 0.75;

describe('视频模型每一档分辨率都有自己的价行且毛利 ≥ 75%', () => {
  it('decor 声明的多档模型在 model_price 里逐档有行', async () => {
    const { db } = await createKernelTestDb();
    const live = new Set(
      (
        await db
          .select({ id: schema.modelProviderRoute.canonicalModelId })
          .from(schema.modelProviderRoute)
          .where(eq(schema.modelProviderRoute.enabled, true))
      ).map((r) => r.id)
    );
    const problems: string[] = [];
    let checked = 0;
    // Edit Video 池面(EDIT_VIDEO_MODEL_DECOR)同一纪律:加档忘了配价当场红(LQW-37)。
    for (const [model, decor] of [
      ...Object.entries(VIDEO_MODEL_DECOR),
      ...Object.entries(EDIT_VIDEO_MODEL_DECOR),
    ]) {
      const tiers = (decor.resolutions ?? []).map((r) => String(r).toLowerCase());
      if (tiers.length < 2 || !live.has(model)) continue;
      const rows = await db
        .select({
          credits: schema.modelPrice.credits,
          unit: schema.modelPrice.unit,
          variant: schema.modelPrice.variant,
          cost: schema.modelPrice.unitCostUsdEst,
          effectiveAt: schema.modelPrice.effectiveAt,
        })
        .from(schema.modelPrice)
        .where(eq(schema.modelPrice.canonicalModelId, model));
      if (!rows.some((r) => r.unit === 'second')) continue; // 按条 / token 计价的不在本哨兵范围
      checked += 1;
      const newest = newestPriceByVariant(
        rows.map((r) => ({ ...r, effectiveAt: r.effectiveAt as Date }))
      );
      for (const tier of tiers) {
        const row = newest.get(tier);
        if (!row) {
          problems.push(`${model}: 档 ${tier} 没有 variant 价行`);
          continue;
        }
        const cost = Number(row.cost ?? 0);
        if (!(cost > 0)) {
          problems.push(`${model}@${tier}: 价行没有成本估算`);
          continue;
        }
        const margin = 1 - cost / (row.credits * CREDIT_USD);
        if (margin < FLOOR) {
          problems.push(`${model}@${tier}: 毛利 ${(margin * 100).toFixed(1)}% < 75%(${row.credits} 分/秒 vs $${cost}/秒)`);
        }
      }
    }
    expect(checked).toBeGreaterThan(0);
    expect(problems, problems.join('\n')).toEqual([]);
  }, 120_000);
});
