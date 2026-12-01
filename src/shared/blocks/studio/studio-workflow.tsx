'use client';

import { memo, useMemo, useState } from 'react';
import {
  Background,
  BackgroundVariant,
  Handle,
  MiniMap,
  Position,
  ReactFlow,
  type Connection,
  type Edge,
  type Node,
  type NodeProps,
  type ReactFlowInstance,
} from '@xyflow/react';
import { Film, ImageIcon, Music2, Type, UserRound } from 'lucide-react';

import { useStudioCopy } from './studio-copy';

import '@xyflow/react/dist/style.css';

import type {
  CanvasDocument,
  CanvasNode,
} from '@/shared/contracts/director-canvas';

import { studioNodeContent, type StudioProjection } from './studio-types';

type CardData = ReturnType<typeof studioNodeContent> & {
  node: CanvasNode;
  state?: string;
  ports?: string[];
};
type FlowNode = Node<CardData, 'media'>;

export const MediaNode = memo(function MediaNode({
  data,
  selected,
}: NodeProps<FlowNode>) {
  const copy = useStudioCopy();
  const { node } = data;
  const source =
    node.type === 'text'
      ? 'text'
      : node.type === 'entity'
        ? 'entity'
        : node.type === 'asset'
          ? node.data.mediaKind
          : node.type === 'shot'
            ? data.kind === 'image'
              ? 'image'
              : 'video'
            : null;
  const targets =
    node.type === 'asset'
      ? (data.ports ?? [])
      : node.type === 'shot'
        ? ['character', 'location', 'prop', 'continuity']
        : node.type === 'timeline'
          ? ['timeline-media', 'timeline-bgm', 'timeline-vo']
          : [];
  const Icon =
    node.type === 'text'
      ? Type
      : node.type === 'entity'
        ? UserRound
        : data.kind === 'audio'
          ? Music2
          : data.kind === 'image'
            ? ImageIcon
            : Film;
  return (
    <div
      className={`w-[260px] overflow-hidden rounded-xl border bg-[#232323] shadow-lg ${selected ? 'border-[#c9ff67] ring-1 ring-[#c9ff67]' : 'border-white/10'}`}
    >
      <div className="flex h-10 items-center gap-2 px-3 text-xs font-medium">
        <Icon size={14} />
        <span className="truncate">{data.title}</span>
      </div>
      {data.thumbnail ? (
        <img
          src={data.thumbnail}
          alt={data.title}
          className="h-[146px] w-full object-cover"
          draggable={false}
        />
      ) : data.kind === 'video' && data.url ? (
        <video
          src={data.url}
          className="h-[146px] w-full object-cover"
          preload="metadata"
          muted
        />
      ) : (
        <div className="flex min-h-[110px] items-center justify-center p-4 text-xs text-white/45">
          {data.text ? (
            <p className="line-clamp-6 w-full whitespace-pre-wrap text-white/75">
              {data.text}
            </p>
          ) : (
            <Icon size={32} strokeWidth={1} />
          )}
        </div>
      )}
      {data.state || data.availability ? (
        <div className="border-t border-white/10 px-3 py-2 text-[11px] text-white/55">
          {copy(data.state || data.availability)}
        </div>
      ) : null}
      {targets.map((id, index) => (
        <Handle
          key={id}
          id={id}
          type="target"
          position={Position.Left}
          title={id}
          aria-label={`${data.title}: ${id} input`}
          style={{
            top: 44 + index * 25,
            background: '#a9c8ff',
            width: 9,
            height: 9,
          }}
        />
      ))}
      {source ? (
        <Handle
          id={source}
          type="source"
          position={Position.Right}
          title={source}
          aria-label={`${data.title}: ${source} output`}
          style={{ background: '#c9ff67', width: 9, height: 9 }}
        />
      ) : null}
    </div>
  );
});
const nodeTypes = { media: MediaNode };

export function StudioWorkflow({
  document,
  source,
  selectedId,
  selectedIds,
  states,
  inputs,
  onSelect,
  onSelection,
  onChange,
  onConnect,
  minimap,
  hideEdges,
  snap,
  flowRef,
}: {
  document: CanvasDocument;
  source: StudioProjection;
  selectedId: string | null;
  selectedIds: string[];
  states: Map<string, string>;
  inputs: import('@/shared/contracts/director-canvas').CanvasSnapshot['inputs'];
  onSelect: (id: string | null) => void;
  onSelection: (ids: string[]) => void;
  onChange: (change: (document: CanvasDocument) => CanvasDocument) => void;
  onConnect: (connection: Connection) => void;
  minimap: boolean;
  hideEdges: boolean;
  snap: boolean;
  flowRef: React.MutableRefObject<ReactFlowInstance | null>;
}) {
  const [positions, setPositions] = useState<
    Record<string, { x: number; y: number }>
  >({});
  const nodes = useMemo<Node[]>(
    () => [
      ...document.groups.map((group) => ({
        id: group.id,
        type: 'group',
        position: positions[group.id] ?? group.position,
        data: { label: group.title },
        style: {
          width: group.width,
          height: group.height,
          background: '#ffffff04',
          border: '1px solid #ffffff25',
          borderRadius: 16,
          color: '#aaa',
        },
      })),
      ...document.nodes.map((node) => ({
        id: node.id,
        type: 'media',
        position: positions[node.id] ?? node.position,
        parentId: node.groupId,
        selected: selectedIds.includes(node.id) || node.id === selectedId,
        data: {
          ...studioNodeContent(node, source),
          node,
          state: states.get(node.id),
          ports: inputs[node.id]?.ports,
        },
      })),
    ],
    [document, positions, selectedId, selectedIds, source, states, inputs]
  );
  return (
    <ReactFlow<Node, Edge>
      nodes={nodes}
      edges={
        hideEdges
          ? []
          : document.edges.map((edge) => ({
              ...edge,
              deletable: edge.mode === 'input',
              animated: false,
              style: {
                stroke: edge.mode === 'projected' ? '#737373' : '#a9c8ff',
              },
              label: edge.mode === 'projected' ? edge.targetHandle : undefined,
            }))
      }
      nodeTypes={nodeTypes}
      defaultViewport={document.viewport}
      colorMode="dark"
      minZoom={0.1}
      maxZoom={2}
      snapToGrid={snap}
      snapGrid={[20, 20]}
      selectionOnDrag
      panOnDrag={[1, 2]}
      multiSelectionKeyCode="Shift"
      deleteKeyCode={null}
      onInit={(instance) => {
        flowRef.current = instance;
      }}
      onNodeClick={(_, node) => {
        if (node.type !== 'group') onSelect(node.id);
      }}
      onPaneClick={() => onSelect(null)}
      onSelectionChange={({ nodes: selected }) =>
        onSelection(
          selected
            .filter((node) => node.type !== 'group')
            .map((node) => node.id)
        )
      }
      onNodesChange={(changes) => {
        const moved: Record<string, { x: number; y: number }> = {};
        for (const change of changes)
          if (change.type === 'position' && change.position)
            moved[change.id] = change.position;
        if (Object.keys(moved).length)
          setPositions((old) => ({ ...old, ...moved }));
      }}
      onNodeDragStop={(_, dragged, moved) => {
        const list = moved.length ? moved : [dragged];
        onChange((doc) => ({
          ...doc,
          nodes: doc.nodes.map((node) => {
            const next = list.find((item) => item.id === node.id);
            return next ? { ...node, position: next.position } : node;
          }),
          groups: doc.groups.map((group) => {
            const next = list.find((item) => item.id === group.id);
            return next ? { ...group, position: next.position } : group;
          }),
        }));
        setPositions({});
      }}
      onMoveEnd={(_, viewport) => onChange((doc) => ({ ...doc, viewport }))}
      onConnect={onConnect}
      onEdgesDelete={(edges) =>
        onChange((doc) => ({
          ...doc,
          edges: doc.edges.filter(
            (edge) =>
              edge.mode === 'projected' ||
              !edges.some((item) => item.id === edge.id)
          ),
        }))
      }
      proOptions={{ hideAttribution: true }}
    >
      <Background
        color="#343434"
        variant={BackgroundVariant.Dots}
        gap={24}
        size={1}
      />
      {minimap ? (
        <MiniMap
          pannable
          zoomable
          style={{ background: '#232323', bottom: 70 }}
          nodeColor="#626262"
        />
      ) : null}
    </ReactFlow>
  );
}
