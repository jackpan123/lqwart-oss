import { expect, it } from 'vitest';

import { sceneCapturePosition } from '@/shared/blocks/studio/studio-scene-3d-placement';
import { CanvasDocument } from '@/shared/contracts/director-canvas';

it('keeps captures below the tool and skips visible assets using their current pipeline positions', () => {
  const document = CanvasDocument.parse({
    schemaVersion: 1,
    nodes: [
      {
        id: 'capture',
        type: 'asset',
        ref: null,
        position: { x: 900, y: 900 },
        data: { mediaKind: 'image' },
      },
      {
        id: 'hidden',
        type: 'asset',
        ref: null,
        position: { x: 100, y: 640 },
        data: { mediaKind: 'image' },
      },
    ],
    edges: [],
    groups: [],
    viewport: { x: 0, y: 0, zoom: 1 },
    pipeline: {
      positions: {
        'scene3d-tool': { x: 100, y: 200 },
        capture: { x: 100, y: 380 },
      },
      visibleNodeIds: ['capture'],
    },
  });
  expect(sceneCapturePosition(document, { x: 0, y: 0 })).toEqual({
    x: 100,
    y: 640,
  });
  document.pipeline!.visibleNodeIds = [];
  expect(sceneCapturePosition(document, { x: 0, y: 0 })).toEqual({
    x: 100,
    y: 380,
  });
});
