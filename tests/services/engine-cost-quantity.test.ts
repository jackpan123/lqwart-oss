import { describe, expect, it } from 'vitest';

import { asyncCostQuantity } from '../../services/platform-executor/src/engine';

const base = {
  adapterSlug: 'minimax',
  canonicalModelId: 'minimax-h3',
  durationSeconds: 5,
};

describe('asyncCostQuantity', () => {
  it('uses explicit quantities and image/job quantities unchanged', () => {
    expect(
      asyncCostQuantity({
        ...base,
        costQuantity: 1,
        responseMeta: { resolution: '768P', usage: { total_seconds: 12 } },
      })
    ).toBe(1);
    expect(
      asyncCostQuantity({
        adapterSlug: 'fal',
        canonicalModelId: 'minimax-h3',
        durationSeconds: 5,
        responseMeta: { resolution: '768P', usage: { total_seconds: 12 } },
      })
    ).toBe(5);
  });

  it('uses metered total seconds only for native H3 768P', () => {
    expect(
      asyncCostQuantity({
        ...base,
        responseMeta: { resolution: '768P', usage: { total_seconds: 12 } },
      })
    ).toBe(12);
    expect(
      asyncCostQuantity({
        ...base,
        responseMeta: { resolution: '768P', usage: { total_seconds: 0 } },
      })
    ).toBe(0);
  });

  it('does not coerce null/undefined/invalid usage to 0', () => {
    for (const total_seconds of [null, undefined, '12', Number.NaN, -1]) {
      expect(
        asyncCostQuantity({
          ...base,
          responseMeta: { resolution: '768P', usage: { total_seconds } },
        })
      ).toBe(5);
    }
    expect(
      asyncCostQuantity({
        ...base,
        durationSeconds: undefined,
        responseMeta: { resolution: '768P', usage: { total_seconds: null } },
      })
    ).toBeNull();
  });

  it('never applies H3-only metering to H3-Max or 2K', () => {
    expect(
      asyncCostQuantity({
        ...base,
        canonicalModelId: 'minimax-h3-max',
        responseMeta: { resolution: '768P', usage: { total_seconds: 12 } },
      })
    ).toBe(5);
    expect(
      asyncCostQuantity({
        ...base,
        responseMeta: { resolution: '2K', usage: { total_seconds: 12 } },
      })
    ).toBe(5);
  });
});
