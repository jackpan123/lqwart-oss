import {
  buildFfmpegPlan,
  type ExportSnapshot,
} from '@/platform/render/ffmpeg-plan';
import { describe, expect, it } from 'vitest';

import { DirectorClipCreateInput } from '@/shared/contracts/director';
import { DIRECTOR_FILTERS } from '@/shared/contracts/director-filter';
import { directorLutCube } from '@/shared/lib/director-lut';
import {
  directorQualityFingerprint,
  directorSceneSlice,
} from '@/shared/models/director-quality-snapshot';

const id = DIRECTOR_FILTERS[0].id;
const snapshot: ExportSnapshot = {
  format: { width: 64, height: 64, fps: 30, sampleRate: 48000 },
  video: [],
  bgm: [],
  vo: [],
  captions: [],
  filters: [
    { filter: { id, intensity: 0.7 }, timelineStartMs: 500, durationMs: 1500 },
  ],
};
describe('real LUT filters', () => {
  it('requires a catalog effect and a hold, rejecting forged IDs and timed source windows', () => {
    const base = {
      track: 'filters',
      kind: 'filter',
      durationMs: 3000,
      style: { filter: { id, intensity: 0.7 } },
    };
    expect(DirectorClipCreateInput.safeParse(base).success).toBe(true);
    for (const patch of [
      { style: {} },
      { style: { filter: { id: 'evil', intensity: 1 } } },
      { sourceInMs: 0 },
      { speed: 2 },
      { style: { filter: { id, intensity: 1.01 } } },
    ])
      expect(
        DirectorClipCreateInput.safeParse({ ...base, ...patch }).success
      ).toBe(false);
  });
  it('converts atlas green rows and blue tiles into cube blue/green/red order with exact intensity blend', () => {
    const pixels = new Uint8Array(24);
    for (let g = 0; g < 2; g++)
      for (let b = 0; b < 2; b++)
        for (let r = 0; r < 2; r++)
          pixels.set(
            [255 - b * 255, r * 255, g * 255],
            (g * 4 + b * 2 + r) * 3
          );
    const lut = { size: 2, pixels };
    const lines = (a: number) =>
      directorLutCube(lut, a)
        .trim()
        .split('\n')
        .slice(3)
        .map((l) => l.split(' ').map(Number));
    expect(lines(0)[1]).toEqual([1, 0, 0]);
    expect(lines(1)[4]).toEqual([0, 0, 0]);
    expect(lines(0.5)[1]).toEqual([1, 0.5, 0]);
  });
  it('fails closed without prepared LUTs, uses trilinear interpolation and exclusive end boundaries', () => {
    expect(() => buildFfmpegPlan(snapshot)).toThrow('Missing prepared');
    const plan = buildFfmpegPlan(snapshot, { filterPaths: ['/tmp/test.cube'] });
    expect(plan.filterComplex).toContain('interp=trilinear');
    expect(plan.filterComplex).toContain('gte(t,0.500)*lt(t,2.000)');
    expect(plan.durationMs).toBe(2000);
    expect(() =>
      buildFfmpegPlan(snapshot, { filterPaths: ['/tmp/x.cube:evil'] })
    ).toThrow();
  });
  it('rebases crossing filters for scene export and invalidates review fingerprints when intensity changes', async () => {
    const cut = directorSceneSlice(snapshot, 1000, 1800);
    expect(cut.filters).toEqual([
      { filter: { id, intensity: 0.7 }, timelineStartMs: 0, durationMs: 800 },
    ]);
    expect(await directorQualityFingerprint(snapshot)).not.toBe(
      await directorQualityFingerprint({
        ...snapshot,
        filters: [{ ...snapshot.filters![0], filter: { id, intensity: 0.2 } }],
      })
    );
  });
});
