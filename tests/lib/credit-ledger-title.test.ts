import { describe, expect, it } from 'vitest';

import {
  creditLedgerEntryTitle,
  titleize,
} from '@/shared/lib/credit-ledger-title';

const spent = {
  kind: 'spent' as const,
  scene: null,
  description: null,
  capability: 'video.motion',
  modelId: 'kling-2-6-motion',
};

describe('creditLedgerEntryTitle', () => {
  it('spent 行优先用库里的正式展示名(走查 Y4:不再是 Kling 2 6 Motion)', () => {
    expect(creditLedgerEntryTitle({ ...spent, modelName: 'Kling 2.6' })).toBe(
      'Kling 2.6'
    );
  });

  it('没有展示名(老数据 / 模型下架)退回 titleize 模型 id', () => {
    expect(creditLedgerEntryTitle({ ...spent, modelName: null })).toBe(
      'Kling 2 6 Motion'
    );
    expect(creditLedgerEntryTitle({ ...spent, modelId: 'gpt-image-2' })).toBe(
      'GPT Image 2'
    );
  });

  it('没有模型的直扣行按 capability 取标题', () => {
    expect(
      creditLedgerEntryTitle({
        ...spent,
        modelId: null,
        modelName: null,
        capability: 'director.agent',
      })
    ).toBe('Director agent');
  });

  it('授予行按场景取标题,不看模型名', () => {
    const grant = {
      kind: 'granted' as const,
      capability: null,
      modelId: null,
      modelName: null,
      description: null,
    };
    expect(creditLedgerEntryTitle({ ...grant, scene: 'renewal' })).toBe(
      'Subscription Refill'
    );
    expect(creditLedgerEntryTitle({ ...grant, scene: 'payment' })).toBe(
      'Credits Purchase'
    );
    expect(
      creditLedgerEntryTitle({
        ...grant,
        scene: 'gift',
        description: 'Welcome',
      })
    ).toBe('Welcome');
    expect(creditLedgerEntryTitle({ ...grant, scene: 'gift' })).toBe(
      'Bonus Credits'
    );
  });

  it('titleize 保留旧规则', () => {
    expect(titleize('veo-3-1')).toBe('VEO 3 1');
    expect(titleize('seedance-v2')).toBe('Seedance V2');
  });
});
