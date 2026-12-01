import { expect, it } from 'vitest';

import { studioCopy } from '@/shared/blocks/studio/studio-copy';
import { CanvasSketch } from '@/shared/contracts/director-canvas';

it('localizes known blockers without changing unknown provider detail or English copy', () => {
  const text =
    'This preview differs from the current selected media, timing or captions. Render the current cut. Complete a playback or evidenced model audio/video review; failed and unknown observations do not approve final export.';
  expect(studioCopy('Shot production', 'zh')).toBe('镜头制作');
  expect(studioCopy('Shot production', 'en')).toBe('Shot production');
  expect(studioCopy('Kling provider request abc123', 'zh')).toBe(
    'Kling provider request abc123'
  );
  expect(studioCopy(text, 'zh')).toContain('不能批准成片导出');
});
it('bounds drawing payloads and rejects invalid pointer coordinates', () => {
  const sketch = {
    aspect: '1:1',
    description: '',
    references: [],
    strokes: [
      { color: '#ffffff', width: 8, erase: false, points: [{ x: 0, y: 1 }] },
    ],
  };
  expect(CanvasSketch.safeParse(sketch).success).toBe(true);
  expect(
    CanvasSketch.safeParse({
      ...sketch,
      strokes: [{ ...sketch.strokes[0], points: [{ x: -1, y: 1 }] }],
    }).success
  ).toBe(false);
  expect(
    CanvasSketch.safeParse({
      ...sketch,
      strokes: Array(201).fill(sketch.strokes[0]),
    }).success
  ).toBe(false);
});
