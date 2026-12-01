import { stableStringify } from '@/platform/kernel/ids';

import {
  CanvasDocument,
  type CanvasEdge,
  type CanvasNode,
} from '@/shared/contracts/director-canvas';
import { md5 } from '@/shared/lib/hash';

export class CanvasError extends Error {
  constructor(
    message: string,
    readonly code: 'validation' | 'conflict' | 'not_found' = 'validation'
  ) {
    super(message);
  }
}
export type CanvasInputs = Record<
  string,
  { fingerprint: string; revision: number }
>;

/** Only editable input edges live here; domain relationships are read projections. */
export function validateCanvasGraph(raw: unknown): CanvasDocument {
  const parsed = CanvasDocument.safeParse(raw);
  if (!parsed.success) throw new CanvasError('Invalid canvas document');
  const document = parsed.data;
  document.edges = document.edges.filter((e) => e.mode === 'input');
  const nodes = new Map(document.nodes.map((n) => [n.id, n]));
  const groups = new Set(document.groups.map((g) => g.id));
  if (
    nodes.size !== document.nodes.length ||
    groups.size !== document.groups.length ||
    new Set(document.edges.map((e) => e.id)).size !== document.edges.length
  )
    throw new CanvasError('Canvas IDs must be unique');
  for (const node of nodes.values())
    if (node.groupId && !groups.has(node.groupId))
      throw new CanvasError('Node group does not exist');
  const ports = new Set<string>();
  for (const edge of document.edges) {
    const source = nodes.get(edge.source),
      target = nodes.get(edge.target);
    if (!source || !target || source.id === target.id)
      throw new CanvasError('Connection needs two existing nodes');
    const kind =
      source.type === 'text'
        ? 'text'
        : source.type === 'asset'
          ? source.data.mediaKind
          : null;
    const compatible =
      kind === 'text'
        ? ['prompt']
        : kind === 'image'
          ? ['reference', 'start-frame']
          : kind === 'video'
            ? ['video-source']
            : kind === 'audio'
              ? ['audio-source']
              : [];
    if (
      target.type !== 'asset' ||
      edge.sourceHandle !== kind ||
      !compatible.includes(edge.targetHandle)
    )
      throw new CanvasError(
        'These ports cannot be connected. Shot and timeline relationships use their editors.'
      );
    const key = `${edge.target}:${edge.targetHandle}`;
    if (edge.targetHandle !== 'reference' && ports.has(key))
      throw new CanvasError('This input accepts only one connection');
    const duplicate = `${key}:${edge.source}`;
    if (ports.has(duplicate)) throw new CanvasError('Duplicate connection');
    ports.add(key);
    ports.add(duplicate);
  }
  const visiting = new Set<string>(),
    visited = new Set<string>();
  function visit(id: string) {
    if (visiting.has(id))
      throw new CanvasError('Input connections cannot form a cycle');
    if (visited.has(id)) return;
    visiting.add(id);
    for (const edge of document.edges)
      if (edge.target === id) visit(edge.source);
    visiting.delete(id);
    visited.add(id);
  }
  for (const id of nodes.keys()) visit(id);
  return document;
}

function ownInput(node: CanvasNode) {
  if (node.type === 'text') return { type: node.type, text: node.data.text };
  if (node.type === 'asset')
    return {
      type: node.type,
      ref: node.ref,
      mediaKind: node.data.mediaKind,
      form: node.data.form,
    };
  return { type: node.type, ref: node.ref };
}
/** Recursive semantic fingerprints invalidate downstream input on source edits. */
export function reviseCanvasInputs(
  document: CanvasDocument,
  previous: CanvasInputs
): CanvasInputs {
  const inputs = { ...previous },
    memo = new Map<string, string>();
  const byId = new Map(document.nodes.map((n) => [n.id, n]));
  function fingerprint(id: string): string {
    const cached = memo.get(id);
    if (cached) return cached;
    const value = stableStringify({
      own: ownInput(byId.get(id)!),
      inputs: document.edges
        .filter((e) => e.mode === 'input' && e.target === id)
        .map((e) => ({
          source: e.source,
          port: e.targetHandle,
          value: fingerprint(e.source),
        })),
    });
    const hash = md5(value);
    memo.set(id, hash);
    return hash;
  }
  for (const node of document.nodes) {
    const value = fingerprint(node.id),
      prior = previous[node.id];
    const revision =
      prior?.fingerprint === value
        ? prior.revision
        : (prior?.revision ?? 0) + 1;
    inputs[node.id] = { fingerprint: value, revision };
    node.inputRevision = revision;
  }
  return inputs;
}

export function projectedCanvasEdge(
  source: string,
  target: string,
  sourceHandle: CanvasEdge['sourceHandle'],
  targetHandle: CanvasEdge['targetHandle'],
  suffix = ''
): CanvasEdge {
  return {
    id: `projection:${md5(`${source}:${target}:${targetHandle}:${suffix}`)}`,
    source,
    target,
    sourceHandle,
    targetHandle,
    mode: 'projected',
  };
}
