/**
 * 面板切模型时的张数 = `CREATE_MODEL_DECOR[slug].defaultCount ?? tool.count[0]`
 * (creation-form-panel.tsx 的 modelUiDefaults),Quality 卡面 = clampQuality
 * (跨模型共享的 quality 状态, 本模型 decor)。默认值只写在装饰声明里,
 * 所以这里直接核声明 + 同一套消费函数。
 */
import { describe, expect, it } from 'vitest';

import {
  clampQuality,
  CREATE_MODEL_DECOR,
  resolveQualityDecor,
} from '@/shared/blocks/image-suite/model-decor';

const byRoute = (routeSlug: string) => {
  const entry = Object.values(CREATE_MODEL_DECOR).find(
    (decor) => decor.routeSlug === routeSlug
  );
  if (!entry) throw new Error(`no decor for route ${routeSlug}`);
  return entry;
};

/** 面板回落:工具未声明 count 时为 1。 */
const countFor = (routeSlug: string) => byRoute(routeSlug).defaultCount ?? 1;

describe('Create Image 默认张数(设计稿 imageCount)', () => {
  const TWO = [
    'nano-banana-2',
    'nano-banana-pro',
    'recraft-v4',
    'grok-imagine',
    'byte-plus-seedream-5-lite',
    'byte-plus-seedream-4-5',
    'byte-plus-seedream-4',
    'qwen-image-2',
    'kling-O1',
    'flux-kontext-pro',
    'flux-2-pro',
    'z-image',
    'qwen-image-max',
    'flux-2-klein-9b',
    'flux-2-max',
    'flux-2-flex',
    'flux-1-dev',
    'flux-1-1-pro',
    'flux-kontext-max',
    'juggernaut-flux-pro',
    // 既有两条先例
    'byte-plus-seedream-5-pro',
    'grok-imagine-image-2',
  ];
  it.each(TWO)('%s 切过来张数为 2', (route) => {
    expect(countFor(route)).toBe(2);
  });

  const ONE = [
    'gpt-image-2',
    'wan2-7-image',
    'kling-3-omni',
    'qwen-image-3',
    'qwen-image',
  ];
  it.each(ONE)('%s 切过来张数仍为 1', (route) => {
    expect(countFor(route)).toBe(1);
  });
});

describe('Create Image Quality 默认', () => {
  const qualityOf = (route: string) =>
    resolveQualityDecor(byRoute(route).extras?.quality);

  it('gpt-image-1-5 三档,默认 medium', () => {
    expect(qualityOf('gpt-image-1-5')).toEqual({
      tiers: ['low', 'medium', 'high'],
      default: 'medium',
    });
  });

  it('grok-imagine-image-2 两档 low/medium,默认 low', () => {
    expect(qualityOf('grok-imagine-image-2')).toEqual({
      tiers: ['low', 'medium'],
      default: 'low',
    });
  });

  it('gpt 面选 high 后切到 grok-imagine-image-2 落 low', () => {
    const decor = qualityOf('grok-imagine-image-2');
    expect(decor).not.toBeNull();
    expect(clampQuality('high', decor!)).toBe('low');
    expect(clampQuality('medium', decor!)).toBe('medium');
  });

  it('gpt-image-2 三档默认 low(LQW-220 分档价落好后恢复)、z-image 默认 medium 不变', () => {
    const decor = qualityOf('gpt-image-2');
    expect(decor).toEqual({ tiers: ['low', 'medium', 'high'], default: 'low' });
    expect(clampQuality('high', decor!)).toBe('high');
    expect(clampQuality('medium', decor!)).toBe('medium');
    expect(clampQuality('auto', decor!)).toBe('low');
    expect(qualityOf('z-image')?.default).toBe('medium');
  });
});
