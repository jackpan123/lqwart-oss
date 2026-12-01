// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';

import {
  duplicateCanvasNodes,
  editCanvasGroup,
} from '@/shared/blocks/studio/studio-canvas-editing';
import { resolveImportFile } from '@/shared/blocks/studio/studio-scene-3d-import';
import { changeJoint } from '@/shared/blocks/studio/studio-scene-3d-joints';
import { CanvasDocument } from '@/shared/contracts/director-canvas';
import {
  defaultScene3D,
  DirectorScene3D,
} from '@/shared/contracts/director-scene-3d';
import { validateSceneGlb } from '@/shared/contracts/director-scene-asset';

function glb(json: unknown) {
  const str = JSON.stringify(json);
  const padded = str.padEnd(Math.ceil(str.length / 4) * 4, ' ');
  const data = new Uint8Array(20 + padded.length);
  const view = new DataView(data.buffer);
  [0x46546c67, 2, data.length, padded.length, 0x4e4f534a].forEach((v, i) =>
    view.setUint32(i * 4, v, true)
  );
  data.set(new TextEncoder().encode(padded), 20);
  return data;
}
describe('scene import', () => {
  it('resolves folder-relative and unique basename files without external requests', () => {
    expect(
      resolveImportFile('pack/materials/../textures/a.png', [
        'pack/textures/a.png',
      ])
    ).toBe('pack/textures/a.png');
    expect(resolveImportFile('a.png', ['pack/textures/a.png'])).toBe(
      'pack/textures/a.png'
    );
    expect(() => resolveImportFile('a.png', ['a/a.png', 'b/a.png'])).toThrow();
    expect(() =>
      resolveImportFile('https://outside.example/a.png', ['a.png'])
    ).toThrow();
    expect(() => resolveImportFile('missing.bin', [])).toThrow();
  });
  it('validates binary length and denies external GLB resources', () => {
    expect(
      validateSceneGlb(
        glb({ asset: { version: '2.0' }, buffers: [{ byteLength: 4 }] })
      )
    ).toBe(true);
    expect(
      validateSceneGlb(
        glb({
          asset: { version: '2.0' },
          images: [{ uri: 'https://example.com/image.png' }],
        })
      )
    ).toBe(false);
    expect(validateSceneGlb(new Uint8Array(3))).toBe(false);
    const wrong = glb({ asset: { version: '2.0' } });
    wrong[8] = 0;
    expect(validateSceneGlb(wrong)).toBe(false);
  });
  it('persists owned model/panorama data and rejects remote or transient URLs', () => {
    const url =
      'https://media.example.com/uploads/director3d/user/story/0123-abcd.glb';
    const scene = defaultScene3D();
    scene.objects.push({
      ...scene.objects[0],
      id: 'import',
      kind: 'model',
      modelUrl: url,
    });
    scene.panorama = {
      url: url.replace('.glb', '.png'),
      name: 'panorama',
      radius: 60,
      rotation: 30,
    };
    expect(DirectorScene3D.parse(scene)).toEqual(scene);
    expect(
      DirectorScene3D.safeParse({
        ...scene,
        panorama: { ...scene.panorama, url: 'blob:temp' },
      }).success
    ).toBe(false);
  });
  it('mirrors shoulder abduction while preserving other joints and axes', () => {
    const pose = {
      head: [10, 20, 30] as [number, number, number],
      leftShoulder: [5, 6, 0] as [number, number, number],
    };
    expect(changeJoint(pose, 'leftShoulder', 2, -1, 90)).toEqual({
      ...pose,
      leftShoulder: [5, 6, -90],
    });
    expect(changeJoint(pose, 'rightShoulder', 2, 1, 90).rightShoulder).toEqual([
      0, 0, 90,
    ]);
  });
});
it('duplicates at current positions and groups without altering source content', () => {
  const doc = CanvasDocument.parse({
    schemaVersion: 1,
    nodes: [
      {
        id: 'a',
        type: 'text',
        position: { x: 0, y: 0 },
        data: { title: 'a', text: 'original', format: 'note' },
      },
    ],
    edges: [],
    groups: [],
    viewport: { x: 0, y: 0, zoom: 1 },
    pipeline: { visibleNodeIds: ['a'], positions: { a: { x: 500, y: 600 } } },
  });
  const result = duplicateCanvasNodes(doc, doc.nodes);
  expect(result.document.nodes[1].position).toEqual({ x: 540, y: 640 });
  const ids = ['a', result.ids[0]];
  const grouped = editCanvasGroup(result.document, ids, 'group');
  expect(grouped.pipeline?.groups?.[0].nodeIds).toEqual(ids);
  const colored = editCanvasGroup(grouped, ids, 'pink');
  expect(colored.pipeline?.groups?.[0].color).toBe('#ec4899');
  const collapsed = editCanvasGroup(colored, ids, 'collapseGroup');
  expect(collapsed.pipeline?.groups?.[0].collapsed).toBe(true);
  expect(editCanvasGroup(collapsed, ids, 'ungroup').pipeline?.groups).toEqual(
    []
  );
  expect(doc.nodes[0]).toEqual(result.document.nodes[0]);
});
