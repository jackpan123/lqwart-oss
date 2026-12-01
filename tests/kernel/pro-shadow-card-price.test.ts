/**
 * Mode 第二档影子条的表单估价 = 内核实扣(LQW-219)。
 *
 * ## 事故形状
 *
 * QA 2026-09-30 生产 896a4236:Ori 聊天出的 seedance-2.0-fast 提案卡(16:9 / 720p /
 * 5s / 音轨关)写 ✦2300,面板同设置 Fast 是 ✦1860 —— 2300 是主条 Normal 的价。
 * `proShadowOf`(config/tools/video-forms.ts)把主条 `{...model}` 摊给影子表单,
 * 只换了 credits / unit,主条的 `creditsByVariant` 原样留在影子身上;而估价是
 * 「命中某档用那一档,否则用 credits」,720p 命中的是**主条**那一档。
 *
 * 内核不读表单估价:受理按 `route.canonicalModelId`(影子 slug)从 model_price 用
 * `pickVariantPrice` 取价 × `billableSeconds`。所以错的是卡(与 Director 的
 * Credits Used 预估、Ori 确认前的余额闸),实扣一直是影子条自己的价 ——
 * seedance-2.0-fast 卡价高于实扣;wan-3.0-prime / ltx-2.5-pro 反过来,卡价低于实扣。
 *
 * ## 这组用例怎么钉
 *
 * 真迁移链 → 目录投影(projectVideoCatalog,两池)→ 表单注册(buildVideoCreationForms)
 * → 与 Ori 同序的 `safeParse → estimateCredits → resolve` → 内核 `acceptJob`。
 * 面上数与 creditsCharged 逐单相等才算过;价表改了这组数跟着走,不写死除验收那两单。
 */
import { acceptJob } from '@/platform/kernel/accept';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import * as schema from '@/config/db/schema.postgres';
import { buildVideoCreationForms } from '@/config/tools/video-forms';
import type { CreationFormDef } from '@/config/tools/types';
import {
  composeVariant,
  creditsForVariant,
} from '@/shared/models/price-variant';
import {
  projectVideoCatalog,
  type VideoModel,
} from '@/shared/models/video-catalog';

import {
  createKernelTestDb,
  seedUser,
  testId,
  type KernelTestDb,
} from './helpers';

let testDb: KernelTestDb;
vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));

let userId: string;
let i2v: VideoModel[];
let t2v: VideoModel[];
let forms: CreationFormDef[];

const IMAGE = 'https://media.example.com/test/lqw-219/start.png';

beforeAll(async () => {
  ({ db: testDb } = await createKernelTestDb());
  userId = await seedUser(testDb);
  await testDb.insert(schema.credit).values({
    id: testId('grant'),
    userId,
    ownerType: 'user' as const,
    ownerId: userId,
    transactionNo: testId('txn'),
    transactionType: 'grant',
    status: 'active',
    credits: 50_000_000,
    remainingCredits: 50_000_000,
  });
  const [models, prices, routes] = await Promise.all([
    testDb
      .select({
        id: schema.canonicalModel.id,
        displayName: schema.canonicalModel.displayName,
        capabilities: schema.canonicalModel.capabilities,
        status: schema.canonicalModel.status,
      })
      .from(schema.canonicalModel),
    testDb
      .select({
        canonicalModelId: schema.modelPrice.canonicalModelId,
        credits: schema.modelPrice.credits,
        unit: schema.modelPrice.unit,
        variant: schema.modelPrice.variant,
        effectiveAt: schema.modelPrice.effectiveAt,
      })
      .from(schema.modelPrice),
    testDb
      .select({
        canonicalModelId: schema.modelProviderRoute.canonicalModelId,
        constraints: schema.modelProviderRoute.constraints,
        priority: schema.modelProviderRoute.priority,
      })
      .from(schema.modelProviderRoute),
  ]);
  // 与内核受理同一个「现在」:resolveModel 取 effective_at <= now() 的价行。
  const now = new Date();
  const rows = models as Parameters<typeof projectVideoCatalog>[0];
  const priceRows = prices as Parameters<typeof projectVideoCatalog>[1];
  i2v = projectVideoCatalog(rows, priceRows, routes, now, 'video.i2v');
  t2v = projectVideoCatalog(rows, priceRows, routes, now, 'video.t2v');
  forms = buildVideoCreationForms(i2v, t2v);
}, 120_000);

const formById = (formId: string): CreationFormDef => {
  const form = forms.find((item) => item.formId === formId);
  if (!form) throw new Error(`missing form ${formId}`);
  return form;
};

/**
 * 与 Ori 确认(shared/models/ori-generation.ts)同序:safeParse → estimateCredits
 * → resolve → 内核受理。返回面上数与内核 creditsCharged。
 */
async function quoteAndCharge(
  form: CreationFormDef,
  raw: Record<string, unknown>
): Promise<{ quoted: number; charged: number }> {
  const parsed = form.inputSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(`${form.formId}: ${parsed.error.message}`);
  }
  const values = parsed.data as Record<string, unknown>;
  const quoted = form.estimateCredits(values);
  const route = form.resolve(values);
  const result = await acceptJob(testDb, {
    ownerId: userId,
    createdByUserId: userId,
    idempotencyKey: testId('idem'),
    capability: route.capability,
    canonicalModelId: route.canonicalModelId,
    input: route.input,
    tool: form.tool,
  });
  if (result.outcome !== 'accepted') {
    throw new Error(`${form.formId}: kernel ${JSON.stringify(result)}`);
  }
  return { quoted, charged: result.job.creditsCharged };
}

const t2vInput = (over: Record<string, unknown> = {}) => ({
  tool: 'create-video',
  prompt: 'a lighthouse at dusk, slow push-in',
  duration: 5,
  resolution: '720p',
  aspectRatio: '16:9',
  generateAudio: false,
  ...over,
});

describe('Mode 影子条提案卡价 = 面板价 = 内核实扣(LQW-219)', () => {
  it('seedance-2.0-fast 16:9 / 720p / 5s / 音轨关:卡价 1860(Fast 372/s),内核实扣 1860', async () => {
    const fast = await quoteAndCharge(
      formById('create-video:seedance-2.0-fast'),
      t2vInput()
    );
    expect(fast).toEqual({ quoted: 1860, charged: 1860 });
    // 面板价签(video-form-panel 的 Mode=Fast):creditsForVariant(active.pro, 档) × 秒数。
    const seedance = t2v.find((model) => model.slug === 'seedance-2.0');
    expect(seedance?.pro?.slug).toBe('seedance-2.0-fast');
    expect(
      creditsForVariant(seedance!.pro!, composeVariant('720p', false)) * 5
    ).toBe(1860);
  }, 60_000);

  it('主条 seedance-2.0(Normal)同设置价不变:卡价 2300,内核实扣 2300', async () => {
    const normal = await quoteAndCharge(
      formById('create-video:seedance-2.0'),
      t2vInput()
    );
    expect(normal).toEqual({ quoted: 2300, charged: 2300 });
  }, 60_000);

  it('两池全部 Mode 影子条与其主条:逐分辨率(含音轨开 / 关)表单估价 = 内核实扣', async () => {
    const mismatches: string[] = [];
    let checked = 0;
    const lanes: [VideoModel[], 'animate-video' | 'create-video'][] = [
      [i2v, 'animate-video'],
      [t2v, 'create-video'],
    ];
    for (const [pool, tool] of lanes) {
      for (const main of pool) {
        const shadows = [
          ...(main.pro ? [main.pro] : []),
          ...(main.tiers ?? []),
        ];
        if (shadows.length === 0) continue;
        // 音频生视频形(0085 LTX 2.5 A2V)按音频秒数计价,形状不同,不在这张扫面里。
        if (main.audioInput) continue;
        const candidates = [
          { slug: main.slug, resolutions: main.resolutions },
          ...shadows.map((shadow) => ({
            slug: shadow.slug,
            resolutions: shadow.resolutions ?? main.resolutions,
          })),
        ];
        for (const candidate of candidates) {
          const form = formById(`${tool}:${candidate.slug}`);
          const resolutions: (string | undefined)[] =
            candidate.resolutions.length > 0
              ? [...candidate.resolutions]
              : [undefined];
          const audios = main.audio ? [false, true] : [undefined];
          for (const resolution of resolutions) {
            for (const generateAudio of audios) {
              const raw: Record<string, unknown> = {
                tool,
                prompt: 'a lighthouse at dusk, slow push-in',
                duration: 5,
                ...(resolution ? { resolution } : {}),
                ...(generateAudio !== undefined ? { generateAudio } : {}),
                ...(tool === 'animate-video'
                  ? { imageUrls: [IMAGE] }
                  : { aspectRatio: '16:9' }),
              };
              const { quoted, charged } = await quoteAndCharge(form, raw);
              checked += 1;
              if (quoted !== charged) {
                mismatches.push(
                  `${form.formId} ${resolution ?? '-'} audio=${String(generateAudio)}: 面上 ${quoted} / 实扣 ${charged}`
                );
              }
            }
          }
        }
      }
    }
    // 至少覆盖 seedance-2.0 / wan-3.0 / ltx-2.5 三对(两池)与 veo-3.1 的多档。
    expect(checked).toBeGreaterThan(20);
    expect(mismatches, mismatches.join('\n')).toEqual([]);
  }, 300_000);
});
