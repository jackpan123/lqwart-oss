/**
 * Upscale 池的分档覆盖哨兵(0104,LQW-45;与 video-tier-coverage.test.ts 同一纪律)。
 *
 * 面上露出的每一档 —— video-suite/data.ts 里 vCube 字段表的 Resolution 浮层 ×
 * Frame Rate 浮层,主条(Standard)与 Pro 影子条各一套 —— 在 model_price 里都必须有
 * 自己的 `<分辨率>@<帧率>fps` 价行,unit = second,且按行上的成本估算毛利 ≥ 75%。
 * 面上多摆一档而忘了配价,那一档会被内核 fail-closed 按最贵档收(面上写 A 扣的是 B);
 * 反过来价表多登记面上不露的档(120fps 未批)也要红。
 *
 * 另在真迁移链上跑验收那四组的受理:面上数 = 内核实扣(每秒价 × 秒数)。
 */
import { acceptJob } from '@/platform/kernel/accept';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import * as schema from '@/config/db/schema.postgres';
import { UPSCALE_MODEL_DECOR } from '@/shared/blocks/image-suite/video-decor';
import { videoToolBySlug } from '@/shared/blocks/video-suite/data';
import { newestPriceByVariant } from '@/shared/models/price-variant';

import { createKernelTestDb, seedUser, testId } from './helpers';

const CREDIT_USD = 0.0028286;
const FLOOR = 0.75;

/** data.ts 里某条模型字段表的一张卡(按落点参数名)的全部选项值。 */
function surfaceValues(modelSlug: string, key: string): unknown[] {
  const tool = videoToolBySlug('video-upscale')!;
  const fields = tool.fieldsByModel?.[modelSlug] ?? tool.fields;
  for (const field of fields) {
    if (field.kind !== 'selectCard' || !field.panel) continue;
    for (const section of field.panel.sections) {
      if (section.kind === 'segmented' && section.param.key === key) {
        return section.options.map((option) => option.value);
      }
    }
  }
  return [];
}

describe('Upscale 池:面上每一档都有价行且毛利 ≥ 75%(0104)', () => {
  it('vCube 主条与 Pro 影子条逐档有 second 价行、不多不少、毛利过线', async () => {
    const { db } = await createKernelTestDb();
    const problems: string[] = [];
    let checked = 0;
    for (const [main, decor] of Object.entries(UPSCALE_MODEL_DECOR)) {
      const resolutions = surfaceValues(main, 'resolution').map(String);
      const frameRates = surfaceValues(main, 'frameRate').map(Number);
      const modes = surfaceValues(main, 'videoMode');
      expect(resolutions.length).toBeGreaterThan(0);
      expect(frameRates.length).toBeGreaterThan(0);
      const models = [
        main,
        ...(modes.includes('pro') && decor.proSlug ? [decor.proSlug] : []),
      ];
      for (const model of models) {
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
        const newest = newestPriceByVariant(
          rows.map((r) => ({ ...r, effectiveAt: r.effectiveAt as Date }))
        );
        const surface = new Set<string>();
        for (const resolution of resolutions) {
          for (const fps of frameRates) {
            const tier = `${resolution}@${fps}fps`.toLowerCase();
            surface.add(tier);
            checked += 1;
            const row = newest.get(tier);
            if (!row) {
              problems.push(`${model}: 档 ${tier} 没有 variant 价行`);
              continue;
            }
            if (row.unit !== 'second') {
              problems.push(`${model}@${tier}: unit ${row.unit} ≠ second`);
            }
            const cost = Number(row.cost ?? 0);
            if (!(cost > 0)) {
              problems.push(`${model}@${tier}: 价行没有成本估算`);
              continue;
            }
            const margin = 1 - cost / (row.credits * CREDIT_USD);
            if (margin < FLOOR) {
              problems.push(
                `${model}@${tier}: 毛利 ${(margin * 100).toFixed(1)}% < 75%(${row.credits} 分/秒 vs $${cost}/秒)`
              );
            }
          }
        }
        // 只登记面上露的档:价表里多出来的档(含不分档行)一律报。
        for (const key of newest.keys()) {
          if (!surface.has(key)) {
            problems.push(
              `${model}: 价表多登记了面上不露的档「${key || 'NULL'}」`
            );
          }
        }
      }
    }
    expect(checked).toBe(12);
    expect(problems, problems.join('\n')).toEqual([]);
  }, 120_000);

  it('FlashVSR 已从这一面撤下(hidden),内核拒单', async () => {
    const { db } = await createKernelTestDb();
    const [row] = await db
      .select({ status: schema.canonicalModel.status })
      .from(schema.canonicalModel)
      .where(eq(schema.canonicalModel.id, 'flashvsr-upscale'));
    expect(row?.status).toBe('hidden');
  }, 120_000);

  it('真迁移链受理:验收四组面上数 = 实扣;缺帧率 fail-closed 到最贵档', async () => {
    const { db } = await createKernelTestDb();
    const userId = await seedUser(db);
    await db.insert(schema.credit).values({
      id: testId('grant'),
      userId,
      ownerType: 'user' as const,
      ownerId: userId,
      transactionNo: testId('txn'),
      transactionType: 'grant',
      status: 'active',
      credits: 1_000_000,
      remainingCredits: 1_000_000,
    });
    const charge = async (
      canonicalModelId: string,
      resolution: string | undefined,
      toolParams: Record<string, unknown>
    ) => {
      const result = await acceptJob(db, {
        ownerId: userId,
        createdByUserId: userId,
        idempotencyKey: testId('idem'),
        capability: 'video.upscale',
        canonicalModelId,
        input: {
          prompt: '',
          videoUrl: 'https://media.example.com/uploads/media/a.mp4',
          duration: 5,
          ...(resolution ? { resolution } : {}),
          toolParams,
        },
      });
      expect(result.outcome).toBe('accepted');
      if (result.outcome !== 'accepted') throw new Error('not accepted');
      return result.job.creditsCharged;
    };
    expect(
      await charge('byteplus-vcube', '2k', {
        frameRate: 30,
        videoMode: 'standard',
      })
    ).toBe(36 * 5);
    expect(
      await charge('byteplus-vcube', '1080p', {
        frameRate: 60,
        videoMode: 'standard',
      })
    ).toBe(36 * 5);
    expect(
      await charge('byteplus-vcube', '4k', {
        frameRate: 30,
        videoMode: 'standard',
      })
    ).toBe(54 * 5);
    expect(
      await charge('byteplus-vcube-pro', '1080p', {
        frameRate: 30,
        videoMode: 'pro',
      })
    ).toBe(107 * 5);
    // 缺帧率 / 120fps(未批)→ 该条最贵档(主条 4k@60 = 89,Pro 849)。
    expect(await charge('byteplus-vcube', '2k', {})).toBe(89 * 5);
    expect(
      await charge('byteplus-vcube-pro', '1080p', { frameRate: 120 })
    ).toBe(849 * 5);
    // FlashVSR hidden → 拒单。
    const flash = await acceptJob(db, {
      ownerId: userId,
      createdByUserId: userId,
      idempotencyKey: testId('idem'),
      capability: 'video.upscale',
      canonicalModelId: 'flashvsr-upscale',
      input: {
        prompt: '',
        videoUrl: 'https://media.example.com/uploads/media/a.mp4',
      },
    });
    expect(flash).toEqual({
      outcome: 'model_unavailable',
      reason: 'MODEL_NOT_LIVE',
    });
  }, 120_000);
});
