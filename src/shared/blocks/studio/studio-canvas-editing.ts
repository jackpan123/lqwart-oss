import type {
  CanvasDocument,
  CanvasNode,
} from '@/shared/contracts/director-canvas';

import { GROUP_COLORS } from './studio-shortcuts';

export function duplicateCanvasNodes(
  doc: CanvasDocument,
  source: CanvasNode[],
  offset = 40
) {
  const ids = new Map(source.map((node) => [node.id, crypto.randomUUID()]));
  const nodes = source.map((node) => {
    const at = doc.pipeline?.positions[node.id] ?? node.position;
    return {
      ...node,
      id: ids.get(node.id)!,
      groupId: undefined,
      inputRevision: 0,
      position: { x: at.x + offset, y: at.y + offset },
    };
  });
  return {
    ids: nodes.map((n) => n.id),
    document: {
      ...doc,
      nodes: [...doc.nodes, ...nodes],
      pipeline: {
        ...doc.pipeline,
        positions: doc.pipeline?.positions ?? {},
        visibleNodeIds: [
          ...(doc.pipeline?.visibleNodeIds ?? []),
          ...nodes.map((n) => n.id),
        ],
      },
    },
  };
}
export function editCanvasGroup(
  doc: CanvasDocument,
  ids: string[],
  action: string,
  color?: string
): CanvasDocument {
  const pipeline = doc.pipeline ?? { positions: {}, visibleNodeIds: [] };
  let groups = pipeline.groups ?? [];
  const selected = new Set(ids);
  const affected = groups.filter((g) =>
    g.nodeIds.some((id) => selected.has(id))
  );
  if (action === 'group') {
    if (ids.length < 2) return doc;
    groups = groups
      .map((g) => ({
        ...g,
        nodeIds: g.nodeIds.filter((id) => !selected.has(id)),
      }))
      .filter((g) => g.nodeIds.length);
    groups = [
      ...groups,
      {
        id: crypto.randomUUID(),
        title: '分组',
        nodeIds: ids,
        color: GROUP_COLORS.white,
        collapsed: false,
      },
    ];
  } else if (action === 'ungroup')
    groups = groups.filter((g) => !affected.includes(g));
  else
    groups = groups.map((g) => {
      if (!affected.includes(g)) return g;
      if (action === 'expandGroup' || action === 'collapseGroup')
        return { ...g, collapsed: action === 'collapseGroup' };
      const palette = Object.values(GROUP_COLORS);
      const nextColor =
        color ??
        GROUP_COLORS[action as keyof typeof GROUP_COLORS] ??
        (action === 'nextGroupColor'
          ? palette[(palette.indexOf(g.color) + 1) % palette.length]
          : undefined);
      return nextColor ? { ...g, color: nextColor } : g;
    });
  return { ...doc, pipeline: { ...pipeline, groups } };
}
