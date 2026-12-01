/**
 * 多档 Mode 卡影子档的价行覆盖哨兵(LQW-74,0103 Veo 3.1 Lite / Fast)。
 *
 * video-tier-coverage.test.ts 只查 decor 主条;影子档(decor.modeTiers 里带 slug 的档)
 * 同一条纪律:面上露的每一档分辨率 × 音轨开 / 关都要有自己的 variant 价行、带成本估算、
 * 毛利 ≥ 75%;影子条 live、有 t2v 路由。钉在真迁移链上 —— 往 modeTiers 加档忘了配价当场红。
 * 另核验收四单的「面上数」= 内核取价规则(pickVariantPrice)× 秒数。
 */
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import * as schema from '@/config/db/schema.postgres';
import { VIDEO_MODEL_DECOR } from '@/shared/blocks/image-suite/video-decor';
import {
  composeVariant,
  newestPriceByVariant,
  pickVariantPrice,
} from '@/shared/models/price-variant';

import { createKernelTestDb } from './helpers';

const CREDIT_USD = 0.0028286;
const FLOOR = 0.75;
const NOW = new Date('2026-09-30T00:00:00Z');

describe('多档 Mode 卡影子档逐档有价且毛利 ≥ 75%(LQW-74)', () => {
  it('decor.modeTiers 的影子档:live、有 t2v 路由、逐档(含音轨)有价行', async () => {
    const { db } = await createKernelTestDb();
    const problems: string[] = [];
    let checked = 0;
    for (const [model, decor] of Object.entries(VIDEO_MODEL_DECOR)) {
      for (const tier of decor.modeTiers ?? []) {
        if (!tier.slug) continue;
        checked += 1;
        const [row] = await db
          .select({ status: schema.canonicalModel.status })
          .from(schema.canonicalModel)
          .where(eq(schema.canonicalModel.id, tier.slug));
        if (row?.status !== 'live') {
          problems.push(`${model}/${tier.value}: ${tier.slug} 不是 live`);
        }
        const routes = await db
          .select({ constraints: schema.modelProviderRoute.constraints })
          .from(schema.modelProviderRoute)
          .where(eq(schema.modelProviderRoute.canonicalModelId, tier.slug));
        if (!routes.some((r) => r.constraints?.includes('"t2v"'))) {
          problems.push(`${model}/${tier.value}: ${tier.slug} 没有 t2v 路由`);
        }
        const prices = await db
          .select({
            credits: schema.modelPrice.credits,
            unit: schema.modelPrice.unit,
            variant: schema.modelPrice.variant,
            cost: schema.modelPrice.unitCostUsdEst,
            effectiveAt: schema.modelPrice.effectiveAt,
          })
          .from(schema.modelPrice)
          .where(eq(schema.modelPrice.canonicalModelId, tier.slug));
        const newest = newestPriceByVariant(
          prices.map((p) => ({ ...p, effectiveAt: p.effectiveAt as Date })),
          NOW
        );
        const resolutions = (tier.resolutions ?? decor.resolutions).map((r) =>
          String(r).toLowerCase()
        );
        const keys = decor.audio
          ? resolutions.flatMap((r) => [r, `${r}+audio`])
          : resolutions;
        for (const key of keys) {
          const price = newest.get(key);
          if (!price) {
            problems.push(`${tier.slug}: 档 ${key} 没有 variant 价行`);
            continue;
          }
          if (price.unit !== 'second') {
            problems.push(
              `${tier.slug}@${key}: unit ${price.unit} 不是 second`
            );
          }
          const cost = Number(price.cost ?? 0);
          if (!(cost > 0)) {
            problems.push(`${tier.slug}@${key}: 没有成本估算`);
            continue;
          }
          const margin = 1 - cost / (price.credits * CREDIT_USD);
          if (margin < FLOOR) {
            problems.push(
              `${tier.slug}@${key}: 毛利 ${(margin * 100).toFixed(1)}% < 75%`
            );
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(0);
    expect(problems, problems.join('\n')).toEqual([]);
  }, 120_000);

  it('验收四单的面上数 = 内核取价 × 秒数:Lite 216 / Fast 640 / Quality 1204 / Fast 带图 8s 1280', async () => {
    const { db } = await createKernelTestDb();
    const perSecond = async (
      id: string,
      resolution: string,
      audio: boolean
    ) => {
      const rows = await db
        .select({
          credits: schema.modelPrice.credits,
          variant: schema.modelPrice.variant,
          effectiveAt: schema.modelPrice.effectiveAt,
        })
        .from(schema.modelPrice)
        .where(eq(schema.modelPrice.canonicalModelId, id));
      return pickVariantPrice(
        rows.map((r) => ({ ...r, effectiveAt: r.effectiveAt as Date })),
        composeVariant(resolution, audio),
        NOW
      )?.credits;
    };
    expect((await perSecond('veo-3.1-lite', '720p', false))! * 4).toBe(216);
    expect((await perSecond('veo-3.1-fast', '720p', false))! * 4).toBe(640);
    expect((await perSecond('veo-3.1', '720p', false))! * 4).toBe(1204);
    expect((await perSecond('veo-3.1-fast', '720p', false))! * 8).toBe(1280);
    // 价签核对(control-behavior):1080p · 4s,音轨开 / 关。
    expect((await perSecond('veo-3.1-lite', '1080p', true))! * 4).toBe(496);
    expect((await perSecond('veo-3.1-lite', '1080p', false))! * 4).toBe(356);
    expect((await perSecond('veo-3.1-fast', '1080p', true))! * 4).toBe(920);
    expect((await perSecond('veo-3.1', '1080p', true))! * 4).toBe(2408);
    expect((await perSecond('veo-3.1-fast', '1080p', true))! * 8).toBe(1840);
  }, 120_000);
});
