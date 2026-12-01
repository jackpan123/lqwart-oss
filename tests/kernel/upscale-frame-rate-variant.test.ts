/**
 * 帧率计价维度的纯函数规则(LQW-45,0104 BytePlus vCube 超分)。
 *
 * 实扣(内核 billingVariant → pickVariantPrice)与价签(creditsForVariant)共用
 * shared/models/price-variant 的同一份规则;这里把两边对同一组请求键的答案钉在
 */
import { describe, expect, it } from 'vitest';

import {
  composeVariant,
  creditsForVariant,
  frameRateOf,
  pickVariantPrice,
} from '@/shared/models/price-variant';

const NOW = new Date('2026-09-29T12:00:00Z');
const row = (credits: number, variant: string | null) => ({
  credits,
  variant,
  effectiveAt: new Date('2026-09-23T00:00:00Z'),
});

/** vCube 主条提案表(按 owner:30 / 60fps,120 未批)。 */
const VCUBE_ROWS = [
  row(18, '1080p@30fps'),
  row(36, '1080p@60fps'),
  row(36, '2k@30fps'),
  row(54, '2k@60fps'),
  row(54, '4k@30fps'),
  row(89, '4k@60fps'),
];
const VCUBE_MODEL = {
  credits: 89,
  creditsByVariant: Object.fromEntries(
    VCUBE_ROWS.map((r) => [r.variant as string, r.credits])
  ),
};

describe('composeVariant · 帧率段', () => {
  it('分辨率 + 帧率拼成 `<res>@<n>fps`,再叠音轨', () => {
    expect(composeVariant('2k', undefined, 30)).toBe('2k@30fps');
    expect(composeVariant(' 4k ', false, 60)).toBe('4k@60fps');
    expect(composeVariant('2k', true, 60)).toBe('2k@60fps+audio');
    expect(composeVariant('1080p', undefined, '60')).toBe('1080p@60fps');
    expect(composeVariant(null, undefined, 30)).toBe('@30fps');
  });

  it('帧率缺失 / 非法 → 不拼帧率段,与 LQW-45 前逐字相同', () => {
    for (const bad of [undefined, null, '', 'fast', 0, -30, 29.97, Number.NaN]) {
      expect(composeVariant('720p', true, bad)).toBe('720p+audio');
      expect(composeVariant('720p', false, bad)).toBe('720p');
      expect(composeVariant(undefined, undefined, bad)).toBeNull();
    }
    // 两参形(既有调用方)不受影响。
    expect(composeVariant('720p', true)).toBe('720p+audio');
    expect(composeVariant(undefined, false)).toBeNull();
  });
});

describe('frameRateOf', () => {
  it('读 toolParams.frameRate,其余形状一律 undefined', () => {
    expect(frameRateOf({ toolParams: { frameRate: 60 } })).toBe(60);
    expect(frameRateOf({ frameRate: 60 })).toBeUndefined();
    expect(frameRateOf({ toolParams: [60] })).toBeUndefined();
    expect(frameRateOf({ toolParams: null })).toBeUndefined();
    expect(frameRateOf(null)).toBeUndefined();
    expect(frameRateOf('x')).toBeUndefined();
  });
});

describe('价表有帧率档:只认精确命中,其余 fail-closed 到最贵档', () => {
  const cases: [string | null, number][] = [
    ['1080p@30fps', 18],
    ['1080p@60fps', 36],
    ['2k@30fps', 36],
    ['2k@60fps', 54],
    ['4K@30FPS', 54],
    ['4k@60fps', 89],
    // 缺帧率 / 不认识的帧率 / 缺分辨率 / 空键 → 最贵档。
    ['2k', 89],
    ['1080p@120fps', 89],
    ['@30fps', 89],
    ['8k@30fps', 89],
    [null, 89],
    // 音轨后缀照常退掉,但只在帧率档之间退。
    ['1080p@30fps+audio', 18],
    ['2k+audio', 89],
  ];
  it.each(cases)('内核 %s → %i', (wanted, credits) => {
    expect(pickVariantPrice(VCUBE_ROWS, wanted, NOW)?.credits).toBe(credits);
  });
  it.each(cases)('价签 %s → %i(与内核同答)', (wanted, credits) => {
    expect(creditsForVariant(VCUBE_MODEL, wanted)).toBe(credits);
  });

  it('不退到不带帧率的分辨率档(诱饵行更便宜也不行)', () => {
    const withDecoy = [...VCUBE_ROWS, row(5, '2k'), row(4, null)];
    expect(pickVariantPrice(withDecoy, '2k', NOW)?.credits).toBe(89);
    expect(pickVariantPrice(withDecoy, null, NOW)?.credits).toBe(89);
    expect(
      creditsForVariant(
        {
          credits: 89,
          creditsByVariant: { ...VCUBE_MODEL.creditsByVariant, '2k': 5 },
        },
        '2k'
      )
    ).toBe(89);
  });
});

describe('价表没有帧率档:帧率段被剥掉,答案与不带帧率逐字相同', () => {
  const tiered = [row(160, '720p'), row(248, '1080p')];
  const audioTiered = [
    row(124, '720p'),
    row(177, '720p+audio'),
    row(248, '1080p+audio'),
  ];
  const flat = [row(195, null)];
  const tables = { tiered, audioTiered, flat };
  const wants: [string | null | undefined, boolean | undefined][] = [
    ['720p', undefined],
    ['720p', true],
    ['1080p', false],
    ['1080p', true],
    ['4k', undefined],
    [undefined, true],
    [undefined, undefined],
  ];
  for (const [name, rows] of Object.entries(tables)) {
    const model = {
      credits: pickVariantPrice(rows, null, NOW)!.credits,
      creditsByVariant: Object.fromEntries(
        rows
          .filter((r) => r.variant !== null)
          .map((r) => [r.variant as string, r.credits])
      ),
    };
    for (const [resolution, audio] of wants) {
      for (const fps of [30, 60, 120]) {
        it(`${name}:${resolution ?? '∅'} / audio ${String(audio)} / ${fps}fps`, () => {
          const bare = composeVariant(resolution, audio);
          const withFps = composeVariant(resolution, audio, fps);
          expect(pickVariantPrice(rows, withFps, NOW)).toBe(
            pickVariantPrice(rows, bare, NOW)
          );
          expect(creditsForVariant(model, withFps)).toBe(
            creditsForVariant(model, bare)
          );
        });
      }
    }
  }
});
