import { describe, expect, it } from 'vitest';

import { lipsyncNative768Issue } from '@/platform/production/runtime';

const settings = { resolution: '768p' };

describe('lipsyncNative768Issue', () => {
  it('accepts verified native 768 dimensions and rejects sub-768 output', () => {
    expect(lipsyncNative768Issue(settings, { width: 1366, height: 768 })).toBeNull();
    expect(lipsyncNative768Issue(settings, { width: 768, height: 1366 })).toBeNull();
    expect(lipsyncNative768Issue(settings, { width: 1280, height: 720 })).toMatch(
      /below the 768p short edge/
    );
    expect(lipsyncNative768Issue(settings, { width: 720, height: 1280 })).toMatch(
      /below the 768p short edge/
    );
  });

  it('fails closed when the result has no verified dimensions', () => {
    expect(lipsyncNative768Issue(settings, null)).toMatch(
      /no verified native dimensions/
    );
    expect(lipsyncNative768Issue(settings, {})).toMatch(
      /no verified native dimensions/
    );
    expect(
      lipsyncNative768Issue(settings, { width: null, height: null })
    ).toMatch(/no verified native dimensions/);
  });

  it('is not applied to non-768 runs', () => {
    expect(
      lipsyncNative768Issue({ resolution: '1080p' }, { width: 720, height: 1280 })
    ).toBeNull();
    expect(
      lipsyncNative768Issue({ resolution: '2K' }, { width: 720, height: 1280 })
    ).toBeNull();
    expect(lipsyncNative768Issue({}, { width: 720, height: 1280 })).toBeNull();
  });
});
