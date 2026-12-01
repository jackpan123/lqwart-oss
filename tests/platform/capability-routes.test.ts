import {
  matchingCapabilityRoutes,
  resolveCapabilityRoute,
} from '@/platform/registry/capability-routes';
import { describe, expect, it } from 'vitest';

describe('matchingCapabilityRoutes', () => {
  const rows = [
    { id: 't2i', constraints: '["t2i"]' },
    { id: 'i2i', constraints: '["i2i"]' },
    { id: 'both', constraints: '["t2i","i2i"]' },
  ];

  it('returns every overlapping row instead of silently taking priority first', () => {
    expect(
      matchingCapabilityRoutes(rows, 'image.t2i').map((route) => route.id)
    ).toEqual(['t2i', 'both']);
  });

  it('treats null, malformed, and non-array constraints as unrestricted', () => {
    expect(
      matchingCapabilityRoutes(
        [
          { id: 'null', constraints: null },
          { id: 'bad', constraints: '{' },
          { id: 'object', constraints: '{}' },
        ],
        'image.i2i'
      ).map((route) => route.id)
    ).toEqual(['null', 'bad', 'object']);
  });

  it('treats a missing capability lane as unrestricted', () => {
    expect(matchingCapabilityRoutes(rows, undefined)).toEqual(rows);
  });
});

describe('resolveCapabilityRoute', () => {
  it('picks the unique top-priority match over a lower-priority escape hatch', () => {
    const resolved = resolveCapabilityRoute(
      [
        { id: 'primary', constraints: '["t2i"]', priority: 50 },
        { id: 'escape-hatch', constraints: null, priority: 100 },
      ],
      'image.t2i'
    );
    expect(resolved).toEqual({
      outcome: 'selected',
      route: { id: 'primary', constraints: '["t2i"]', priority: 50 },
    });
  });

  it('reports ambiguity ONLY on a same-priority tie (no deterministic winner)', () => {
    expect(
      resolveCapabilityRoute(
        [
          { id: 'a', constraints: '["t2i"]', priority: 50 },
          { id: 'b', constraints: null, priority: 50 },
        ],
        'image.t2i'
      )
    ).toEqual({ outcome: 'ambiguous' });
  });

  it('reports none when no row covers the lane', () => {
    expect(
      resolveCapabilityRoute(
        [{ id: 'i2i-only', constraints: '["i2i"]', priority: 50 }],
        'image.t2i'
      )
    ).toEqual({ outcome: 'none' });
  });

  it('a lower-priority tie behind a unique leader does not block selection', () => {
    const resolved = resolveCapabilityRoute(
      [
        { id: 'leader', constraints: null, priority: 50 },
        { id: 'tied-1', constraints: null, priority: 100 },
        { id: 'tied-2', constraints: null, priority: 100 },
      ],
      'image.t2i'
    );
    expect(resolved.outcome).toBe('selected');
    if (resolved.outcome !== 'selected') return;
    expect(resolved.route.id).toBe('leader');
  });
});
