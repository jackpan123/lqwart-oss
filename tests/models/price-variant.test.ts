/**
 * 按档取价的**唯一一份规则**(`shared/models/price-variant.ts`,迁移 0074)。
 *
 * 目录投影/价签决定**面上显示多少**。各写一份的下场是「面上写 A、扣的是 B」——
 * 用户会觉得被偷了钱,而且不会有任何一层报错。所以规则只有这一份,这组用例钉它。
 *
 * 内核那一侧另有 `tests/kernel/accept-price-variant.test.ts` 走 PGlite 真迁移链
 * 端到端验一遍(那边验的是「接进去了」,这边验的是「规则本身对」)。
 */
import { describe, expect, it } from 'vitest';

import {
  composeVariant,
  creditsForVariant,
  newestPriceByVariant,
  pickVariantPrice,
} from '@/shared/models/price-variant';

const NOW = new Date('2026-09-05T00:00:00Z');
const ago = (hours: number) => new Date(NOW.getTime() - hours * 3600_000);
const ahead = (hours: number) => new Date(NOW.getTime() + hours * 3600_000);

const row = (
  credits: number,
  variant: string | null,
  effectiveAt: Date = ago(1)
) => ({ credits, variant, effectiveAt });

describe('pickVariantPrice', () => {
  it('一行分档价都没有时,永远返回那条不分档的行(= 加这一列之前的行为)', () => {
    const rows = [row(460, null)];

    // 给档、不给档、给一个根本不存在的档 —— 都是同一行。
    expect(pickVariantPrice(rows, null, NOW)?.credits).toBe(460);
    expect(pickVariantPrice(rows, '1080p', NOW)?.credits).toBe(460);
    expect(pickVariantPrice(rows, '4k', NOW)?.credits).toBe(460);
  });

  it('命中某档就用那一档', () => {
    const rows = [row(460, null), row(965, '1080p'), row(2200, '4k')];

    expect(pickVariantPrice(rows, '1080p', NOW)?.credits).toBe(965);
    expect(pickVariantPrice(rows, '4k', NOW)?.credits).toBe(2200);
  });

  it('不分大小写、忽略首尾空白(端点枚举里 2K / 768P 是照抄的大写)', () => {
    const rows = [row(460, null), row(700, '2K')];

    for (const wanted of ['2K', '2k', ' 2k ', '2K ']) {
      expect(pickVariantPrice(rows, wanted, NOW)?.credits).toBe(700);
    }
  });

  it('没命中 / 没给档 → 取分档价里最贵的一行(fail-closed)', () => {
    const rows = [row(460, null), row(965, '1080p'), row(2200, '4k')];

    // 这三种都算「没给档」。
    for (const wanted of [null, undefined, '', '   ']) {
      expect(pickVariantPrice(rows, wanted, NOW)?.credits).toBe(2200);
    }
    // 端点认识但我们没配价的档,同样按最贵的收 —— 而不是悄悄回落到 460。
    expect(pickVariantPrice(rows, '8k', NOW)?.credits).toBe(2200);
  });

  it('fail-closed 只在真有分档行时才生效:全是不分档行就照常回落', () => {
    const rows = [row(460, null), row(300, null, ago(48))];

    expect(pickVariantPrice(rows, '4k', NOW)?.credits).toBe(460);
  });

  it('同一档多版本取 effective_at 最新的那条(价表只增不改)', () => {
    const rows = [
      row(800, '1080p', ago(72)),
      row(965, '1080p', ago(2)),
      row(460, null, ago(100)),
    ];

    expect(pickVariantPrice(rows, '1080p', NOW)?.credits).toBe(965);
  });

  it('未来生效的行不参与选行(与现行价闸同一条)', () => {
    const rows = [row(460, null), row(9999, '1080p', ahead(24))];

    // 未来那条不算数 → 没有任何现行分档行 → 回落不分档那行。
    expect(pickVariantPrice(rows, '1080p', NOW)?.credits).toBe(460);
    expect(pickVariantPrice(rows, null, NOW)?.credits).toBe(460);
  });

  it('一行现行价都没有 → null(调用方据此拒单 / 不上架)', () => {
    expect(pickVariantPrice([], '1080p', NOW)).toBeNull();
    expect(pickVariantPrice([row(9999, null, ahead(1))], null, NOW)).toBeNull();
  });

  it('缺省的 variant 键与写 null 等价', () => {
    const rows = [{ credits: 460, effectiveAt: ago(1) }];

    expect(pickVariantPrice(rows, '1080p', NOW)?.credits).toBe(460);
  });
});

/*
 * 音轨维度(迁移 0082,owner 2026-09-08「音轨开关要影响价」):按音轨分价的模型
 * 把音轨开的价写成 `'<档>+audio'` 行;请求键由 composeVariant 拼,`+audio`
 * 命不中退到不带后缀的档 —— 没按音轨分价的模型(表单默认送 generateAudio:true)
 */
describe('composeVariant', () => {
  it('音轨开 → 档键带 +audio 后缀;关 / 未知 → 只有档', () => {
    expect(composeVariant('720p', true)).toBe('720p+audio');
    expect(composeVariant('720p', false)).toBe('720p');
    expect(composeVariant('720p', undefined)).toBe('720p');
    expect(composeVariant(' 720p ', true)).toBe('720p+audio');
  });

  it('没给档:音轨开 → 裸 +audio(只会落到 fail-closed);关 → null', () => {
    expect(composeVariant(null, true)).toBe('+audio');
    expect(composeVariant('   ', true)).toBe('+audio');
    expect(composeVariant(undefined, false)).toBeNull();
    expect(composeVariant('', undefined)).toBeNull();
  });
});

describe('pickVariantPrice · 音轨维度', () => {
  const rows = [
    row(619, null),
    row(124, '720p'),
    row(177, '720p+audio'),
    row(177, '1080p'),
    row(248, '1080p+audio'),
  ];

  it('命中 +audio 行就用它;音轨关用不带后缀的档', () => {
    expect(pickVariantPrice(rows, '720p+audio', NOW)?.credits).toBe(177);
    expect(pickVariantPrice(rows, '720p', NOW)?.credits).toBe(124);
    expect(pickVariantPrice(rows, '1080p+audio', NOW)?.credits).toBe(248);
    expect(pickVariantPrice(rows, '1080P+AUDIO', NOW)?.credits).toBe(248);
  });

  it('没有 +audio 行的档:退到不带后缀的那一档(没按音轨分价的模型行为不变)', () => {
    const tiered = [row(460, null), row(965, '1080p'), row(2200, '4k')];
    expect(pickVariantPrice(tiered, '1080p+audio', NOW)?.credits).toBe(965);
    expect(pickVariantPrice(tiered, '4k+audio', NOW)?.credits).toBe(2200);
    // 一行分档价都没有的模型:+audio 与从前一样落到不分档那行。
    expect(pickVariantPrice([row(460, null)], '720p+audio', NOW)?.credits).toBe(
      460
    );
  });

  it('反向不退:表里只有 +audio 行、请求音轨关 → fail-closed 取最贵,不少收', () => {
    const audioOnly = [
      row(100, null),
      row(177, '720p+audio'),
      row(248, '1080p+audio'),
    ];
    expect(pickVariantPrice(audioOnly, '720p', NOW)?.credits).toBe(248);
    // 裸 +audio(没给档)同样落到最贵。
    expect(pickVariantPrice(rows, '+audio', NOW)?.credits).toBe(248);
  });
});

describe('creditsForVariant · 音轨维度(面上价签,与内核同一条退档规则)', () => {
  const model = {
    credits: 619,
    creditsByVariant: {
      '720p': 124,
      '720p+audio': 177,
      '1080p': 177,
      '1080p+audio': 248,
      '4k': 619,
    },
  };

  it('命中 +audio 行用它,否则退到档,再否则退到模型价', () => {
    expect(creditsForVariant(model, '720p+audio')).toBe(177);
    expect(creditsForVariant(model, '720p')).toBe(124);
    expect(creditsForVariant(model, '4k+audio')).toBe(619);
    expect(creditsForVariant(model, '8k+audio')).toBe(619);
    expect(creditsForVariant(model, null)).toBe(619);
  });
});

describe('newestPriceByVariant', () => {
  it('每档各取最新;NULL 那组的键是空串', () => {
    const rows = [
      row(460, null, ago(100)),
      row(500, null, ago(1)),
      row(800, '1080p', ago(72)),
      row(965, '1080p', ago(2)),
      row(9999, '4k', ahead(1)),
    ];

    const newest = newestPriceByVariant(rows, NOW);
    expect(newest.get('')?.credits).toBe(500);
    expect(newest.get('1080p')?.credits).toBe(965);
    // 未来生效的那档整个不出现,而不是出现一个未来价。
    expect(newest.has('4k')).toBe(false);
  });
});
