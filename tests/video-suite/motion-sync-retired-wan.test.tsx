/**
 * LQW-222:Lqwart Motion(wan2-2)从 Motion Sync 选择器藏起后的回落。
 * 池用真实 projectMotionSyncCatalog 的产出;wan2-2 段对不上就落默认 Kling 3.0。
 */
import { describe, expect, it } from 'vitest';

import { resolveVideoModelSegment } from '@/shared/blocks/video-suite/model-route';
import { projectMotionSyncCatalog } from '@/shared/models/video-catalog';

const NOW = new Date('2026-09-30T00:00:00Z');
const PAST = new Date('2026-09-29T00:00:00Z');
const ids = [
  'kling-v3-motion',
  'kling-v3-motion-pro',
  'kling-2-6-motion',
  'kling-2-6-motion-pro',
  'wan-motion',
  'dreamactor-v2',
];
const models = ids.map((id) => ({
  id,
  displayName: id,
  capabilities: id === 'dreamactor-v2' ? '{"actor":true,"motion":true}' : '{"motion":true}',
  status: 'live',
}));
const prices = ids.map((id) => ({
  canonicalModelId: id,
  credits: 30,
  unit: 'job',
  effectiveAt: PAST,
}));
const routes = ids.map((id) => ({
  canonicalModelId: id,
  constraints: id === 'dreamactor-v2' ? '["actor","motion"]' : '["motion"]',
  priority: 55,
}));

describe('Motion Sync 藏起 wan-motion', () => {
  const pool = projectMotionSyncCatalog(models, prices, routes, NOW);

  it('池里没有 wan2-2', () => {
    expect(pool.map((m) => m.routeSlug)).not.toContain('wan2-2');
    expect(pool).toHaveLength(3);
  });

  it('直开 /wan2-2 与 last-model=wan2-2 的回访都落 Kling 3.0', () => {
    const hit = resolveVideoModelSegment(pool, 'wan2-2', 'kling-v3');
    expect(hit?.slug).toBe('kling-v3-motion');
  });

  it('仍在池里的段照常命中', () => {
    expect(resolveVideoModelSegment(pool, 'kling2-6', 'kling-v3')?.slug).toBe(
      'kling-2-6-motion'
    );
  });
});
