import { describe, expect, it } from 'vitest';

import {
  formatServerTiming,
  normalizeMs,
  record,
  type TimingCollector,
} from '@/shared/lib/server-timing';

const fresh = (): TimingCollector => ({ segments: new Map() });

describe('server-timing', () => {
  it('拼头格式', () => {
    const c = fresh();
    record('cfg', 12.34, c);
    record('total', 20, c);
    expect(formatServerTiming(c.segments)).toBe('cfg;dur=12.3, total;dur=20.0');
  });

  it('同名段只记第一次', () => {
    const c = fresh();
    record('owner', 5, c);
    record('owner', 0, c);
    expect(c.segments.get('owner')).toBe(5);
  });

  it('负数与非有限数归零', () => {
    expect(normalizeMs(-3)).toBe(0);
    expect(normalizeMs(NaN)).toBe(0);
    const c = fresh();
    record('x', -1, c);
    expect(formatServerTiming(c.segments)).toBe('x;dur=0.0');
  });

  it('段名只留安全字符', () => {
    const c = fresh();
    record('a b;c', 1, c);
    expect([...c.segments.keys()]).toEqual(['a_b_c']);
  });
});
