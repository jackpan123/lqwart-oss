import { expect, it } from 'vitest';

import type { CanvasDocument } from '@/shared/contracts/director-canvas';
import {
  reviseCanvasInputs,
  validateCanvasGraph,
} from '@/shared/models/director-canvas-graph';

function graph(): CanvasDocument {
  return {
    schemaVersion: 1,
    nodes: ['a', 'b'].map((id) => ({
      id,
      type: 'asset',
      ref: null,
      position: { x: 0, y: 0 },
      inputRevision: 0,
      data: {
        mediaKind: 'image',
        form: { formId: 'create-image:x', values: { prompt: id } },
      },
    })),
    edges: [
      {
        id: 'a-b',
        source: 'a',
        target: 'b',
        sourceHandle: 'image',
        targetHandle: 'reference',
        mode: 'input',
      },
    ],
    groups: [],
    viewport: { x: 0, y: 0, zoom: 1 },
  };
}
it('rejects cycles, incompatible ports, duplicates and missing nodes', () => {
  const cycle = graph();
  cycle.edges.push({ ...cycle.edges[0], id: 'b-a', source: 'b', target: 'a' });
  expect(() => validateCanvasGraph(cycle)).toThrow('cycle');
  const invalid = graph();
  invalid.edges[0].targetHandle = 'audio-source';
  expect(() => validateCanvasGraph(invalid)).toThrow('ports');
  const duplicate = graph();
  duplicate.edges.push({ ...duplicate.edges[0], id: 'duplicate' });
  expect(() => validateCanvasGraph(duplicate)).toThrow('Duplicate');
  const missing = graph();
  missing.nodes.pop();
  expect(() => validateCanvasGraph(missing)).toThrow('existing');
});
it('does not persist client projected edges and propagates semantic input changes downstream', () => {
  const document = graph();
  document.edges.push({
    ...document.edges[0],
    id: 'fake-domain',
    mode: 'projected',
  });
  const valid = validateCanvasGraph(document);
  expect(valid.edges).toHaveLength(1);
  const first = reviseCanvasInputs(valid, {});
  valid.nodes[0].position.x = 500;
  valid.viewport.zoom = 2;
  expect(reviseCanvasInputs(valid, first).b.revision).toBe(1);
  const firstNode = valid.nodes[0];
  if (firstNode.type === 'asset' && firstNode.data.form)
    firstNode.data.form.values.prompt = 'changed';
  expect(reviseCanvasInputs(valid, first).b.revision).toBe(2);
});

it('treats the ordered references as generation input rather than sorting them away', () => {
  const document = graph();
  document.nodes.push({ ...document.nodes[0], id: 'c' });
  document.edges.push({ ...document.edges[0], id: 'c-b', source: 'c' });
  const first = reviseCanvasInputs(validateCanvasGraph(document), {});
  document.edges.reverse();
  expect(reviseCanvasInputs(document, first).b.revision).toBe(
    first.b.revision + 1
  );
});
