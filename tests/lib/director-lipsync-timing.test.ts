import { lipSyncAudioPlan } from '@/platform/render/lipsync-input';
import { describe, expect, it } from 'vitest';

describe('dialogue source timing', () => {
  it('covers the full shot after the observed 1.944 second line without changing speech speed', () => {
    expect(
      lipSyncAudioPlan({
        audioSeconds: 1.944,
        videoSeconds: 5,
        minimumSeconds: 2,
        offsetMs: 0,
      })
    ).toEqual({ offsetMs: 0, durationMs: 5000, needed: true });
  });
  it('preserves a delayed onset and refuses overflow instead of truncating a line', () => {
    expect(
      lipSyncAudioPlan({
        audioSeconds: 2.052,
        videoSeconds: 5,
        minimumSeconds: 2,
        offsetMs: 400,
      })
    ).toEqual({ offsetMs: 400, durationMs: 5000, needed: true });
    expect(() =>
      lipSyncAudioPlan({
        audioSeconds: 4.8,
        videoSeconds: 5,
        minimumSeconds: 2,
        offsetMs: 400,
      })
    ).toThrow('run past');
  });
  it('also pads dialogue already above the model floor, but reuses full-length audio', () => {
    expect(
      lipSyncAudioPlan({
        audioSeconds: 2.556,
        videoSeconds: 5,
        minimumSeconds: 2,
        offsetMs: 0,
      })
    ).toEqual({ offsetMs: 0, durationMs: 5000, needed: true });
    expect(
      lipSyncAudioPlan({
        audioSeconds: 5,
        videoSeconds: 5,
        minimumSeconds: 2,
        offsetMs: 0,
      })
    ).toEqual({ offsetMs: 0, durationMs: 5000, needed: false });
  });
  it('refuses a source shorter than the model minimum instead of inventing more footage', () => {
    expect(() =>
      lipSyncAudioPlan({
        audioSeconds: 1,
        videoSeconds: 1.5,
        minimumSeconds: 2,
        offsetMs: 0,
      })
    ).toThrow('run past');
  });
});
