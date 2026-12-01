// @vitest-environment jsdom
/**
 * 跨工具面 handoff(sessionStorage 包裹)的消费语义。
 * 关键不变量:消费即删(StrictMode 双跑幂等)、tool 不匹配不动包裹、过期不吃。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  peekHandoff,
  stashHandoff,
  takeHandoff,
} from '@/shared/blocks/image-suite/handoff';

afterEach(() => {
  sessionStorage.clear();
  vi.useRealTimers();
});

describe('suite handoff', () => {
  it('round-trips a stashed payload for the matching tool, then deletes it', () => {
    stashHandoff({ tool: 'create-image', refs: ['https://m/x.png'], prompt: 'p' });
    const first = takeHandoff('create-image');
    expect(first).toEqual({
      tool: 'create-image',
      refs: ['https://m/x.png'],
      prompt: 'p',
    });
    // 消费即删:第二次(StrictMode 双跑)拿 null,不会重复回填。
    expect(takeHandoff('create-image')).toBeNull();
  });

  it('round-trips the Create Image Mode / Format combo (LQW-56)', () => {
    stashHandoff({
      tool: 'create-image',
      prompt: 'p',
      mode: 'quality',
      format: 'vector',
    });
    expect(takeHandoff('create-image')).toEqual({
      tool: 'create-image',
      prompt: 'p',
      mode: 'quality',
      format: 'vector',
    });
  });

  it('leaves the parcel untouched for a non-matching tool', () => {
    stashHandoff({ tool: 'edit-image', source: 'https://m/y.png' });
    expect(takeHandoff('create-image')).toBeNull();
    // 路过别的面不弄丢包裹 —— 目标面仍能收到。
    expect(takeHandoff('edit-image')).toEqual({
      tool: 'edit-image',
      source: 'https://m/y.png',
    });
  });

  it('drops parcels older than five minutes', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-12T10:00:00Z'));
    stashHandoff({ tool: 'create-image', prompt: 'stale' });
    vi.setSystemTime(new Date('2026-08-12T10:06:00Z'));
    expect(takeHandoff('create-image')).toBeNull();
  });

  it('survives corrupted storage without throwing', () => {
    sessionStorage.setItem('suite:handoff', '{not json');
    expect(takeHandoff('create-image')).toBeNull();
  });

  it('round-trips the video-suite sections (frames / video / view) verbatim', () => {
    stashHandoff({
      tool: 'animate-video',
      prompt: 'p',
      frames: { start: 'https://m/s.png', end: 'https://m/e.png' },
      video: {
        duration: 10,
        resolution: '1080p',
        aspectRatio: '16:9',
        generateAudio: true,
        mode: 'pro',
        presetId: 'li-golden-hour-glow',
        maskUrl: 'https://m/mask.png',
        targetLook: 'https://m/look.png',
      },
      view: 'templates',
      modelRouteSlug: 'kling-v3',
    });
    expect(takeHandoff('animate-video')).toEqual({
      tool: 'animate-video',
      prompt: 'p',
      frames: { start: 'https://m/s.png', end: 'https://m/e.png' },
      video: {
        duration: 10,
        resolution: '1080p',
        aspectRatio: '16:9',
        generateAudio: true,
        mode: 'pro',
        presetId: 'li-golden-hour-glow',
        maskUrl: 'https://m/mask.png',
        targetLook: 'https://m/look.png',
      },
      view: 'templates',
      modelRouteSlug: 'kling-v3',
    });
  });

  it('peekHandoff 只读不删:同一份包裹随后仍能被 takeHandoff 消费(LQW-270)', () => {
    stashHandoff({ tool: 'create-image', refs: ['https://m/x.png'] });
    expect(peekHandoff('image-variations')).toBeNull();
    expect(peekHandoff('create-image')).toEqual({
      tool: 'create-image',
      refs: ['https://m/x.png'],
    });
    expect(takeHandoff('create-image')).toEqual({
      tool: 'create-image',
      refs: ['https://m/x.png'],
    });
    expect(peekHandoff('create-image')).toBeNull();
  });

  it('peekHandoff 同样不认过期包裹', () => {
    vi.useFakeTimers();
    stashHandoff({ tool: 'create-image', prompt: 'old' });
    vi.advanceTimersByTime(5 * 60_000 + 1);
    expect(peekHandoff('create-image')).toBeNull();
  });
 });
