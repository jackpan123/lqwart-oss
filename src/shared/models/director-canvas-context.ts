import 'server-only';

import { and, eq, inArray, isNull } from 'drizzle-orm';

import { db } from '@/core/db';
import {
  creativeEntityVersion,
  directorShotSpecRevision,
} from '@/config/db/schema';
import type { DirectorStoryResource } from '@/shared/contracts/director';
import type {
  CanvasDocument,
  CanvasNode,
} from '@/shared/contracts/director-canvas';
import {
  CreativeEntityVersionSpec,
  DirectorShotSpec,
} from '@/shared/contracts/director-shot-spec';

import { listStoryEntities } from './creative-entity';
import { getDirectorBoard } from './director-board';
import { CanvasError, projectedCanvasEdge } from './director-canvas-graph';
import { listDirectorClips } from './director-clip';
import { listDirectorStoryResources } from './director-resources';

export async function readCanvasContext(userId: string, storyId: string) {
  const board = await getDirectorBoard(userId, storyId);
  if (!board) throw new CanvasError('Story not found', 'not_found');
  const [entities, resources, clips] = await Promise.all([
    listStoryEntities(userId, storyId),
    listDirectorStoryResources(userId, storyId),
    listDirectorClips(userId, storyId),
  ]);
  const shots = board.scenes.flatMap((scene) => scene.shots);
  const revisionIds = shots.flatMap((shot) =>
    shot.currentSpecRevisionId ? [shot.currentSpecRevisionId] : []
  );
  const specs = revisionIds.length
    ? await db()
        .select()
        .from(directorShotSpecRevision)
        .where(
          and(
            inArray(directorShotSpecRevision.id, revisionIds),
            eq(directorShotSpecRevision.userId, userId),
            eq(directorShotSpecRevision.storyId, storyId)
          )
        )
    : [];
  const entityIds = (entities ?? []).map((e) => e.id);
  const entityVersions = entityIds.length
    ? await db()
        .select()
        .from(creativeEntityVersion)
        .where(
          and(
            inArray(creativeEntityVersion.entityId, entityIds),
            eq(creativeEntityVersion.userId, userId)
          )
        )
    : [];
  const allowedUrls = new Set(
    (resources ?? []).flatMap((r) =>
      r.status === 'completed' && r.url ? [r.url] : []
    )
  );
  for (const row of entityVersions) {
    const spec = CreativeEntityVersionSpec.safeParse(row.spec);
    if (spec.success)
      for (const appearance of spec.data.appearances)
        for (const view of appearance.referenceViews) allowedUrls.add(view.url);
  }
  return {
    storyId,
    board,
    shots,
    entities: entities ?? [],
    resources: resources ?? [],
    clips: clips ?? [],
    specs,
    allowedUrls,
  };
}
export type CanvasContext = Awaited<ReturnType<typeof readCanvasContext>>;

export function resolveCanvasResource(
  context: CanvasContext,
  resourceId: string
): DirectorStoryResource {
  const resource = context.resources.find((r) => r.id === resourceId);
  if (!resource)
    throw new CanvasError(
      'This media is not available in this story. Import it into the story first.'
    );
  return resource;
}

export function assertCanvasOwnedReferences(
  document: CanvasDocument,
  context: CanvasContext
) {
  for (const node of document.nodes) {
    if (
      node.type === 'entity' &&
      !context.entities.some((e) => e.id === node.ref.entityId)
    )
      throw new CanvasError(
        'Character, location or prop is not attached to this story'
      );
    if (
      node.type === 'shot' &&
      !context.shots.some((s) => s.id === node.ref.shotId)
    )
      throw new CanvasError('Shot is not in this story');
    if (node.type === 'timeline' && node.ref.storyId !== context.storyId)
      throw new CanvasError('Timeline is not in this story');
    if (node.type === 'asset' && node.ref) {
      const resource = resolveCanvasResource(context, node.ref.resourceId);
      if (resource.kind !== node.data.mediaKind)
        throw new CanvasError(
          'Media kind does not match the referenced resource'
        );
    }
  }
}

export function initialCanvasDocument(context: CanvasContext): CanvasDocument {
  const nodes: CanvasNode[] = [];
  const add = (node: Omit<CanvasNode, 'position' | 'inputRevision'>) =>
    nodes.push({
      ...node,
      position: {
        x: (nodes.length % 5) * 290,
        y: Math.floor(nodes.length / 5) * 260,
      },
      inputRevision: 0,
    } as CanvasNode);
  for (const entity of context.entities)
    add({
      id: `entity:${entity.id}`,
      type: 'entity',
      ref: { entityId: entity.id },
    } as CanvasNode);
  for (const shot of context.shots)
    add({
      id: `shot:${shot.id}`,
      type: 'shot',
      ref: { shotId: shot.id },
    } as CanvasNode);
  for (const resource of context.resources
    .filter((r) => r.status === 'completed' && !r.canvasNodeId)
    .slice(0, 250))
    add({
      id: `resource:${resource.id}`,
      type: 'asset',
      ref: { resourceId: resource.id },
      data: { mediaKind: resource.kind },
    } as CanvasNode);
  add({
    id: `timeline:${context.storyId}`,
    type: 'timeline',
    ref: { storyId: context.storyId },
  } as CanvasNode);
  return {
    schemaVersion: 1,
    nodes,
    edges: [],
    groups: [],
    viewport: { x: 40, y: 40, zoom: 0.75 },
  };
}

/** Rebuilt from authoritative specs and clips; never written back to the document. */
export function projectCanvasRelationships(
  document: CanvasDocument,
  context: CanvasContext
): CanvasDocument {
  const edges = document.edges.filter((e) => e.mode === 'input');
  const entities = new Map(
    document.nodes.flatMap((n) =>
      n.type === 'entity' ? [[n.ref.entityId, n.id] as const] : []
    )
  );
  const shots = new Map(
    document.nodes.flatMap((n) =>
      n.type === 'shot' ? [[n.ref.shotId, n.id] as const] : []
    )
  );
  const assets = document.nodes.filter(
    (n): n is Extract<CanvasNode, { type: 'asset' }> =>
      n.type === 'asset' && !!n.ref
  );
  for (const row of context.specs) {
    const target = shots.get(row.shotId),
      parsed = DirectorShotSpec.safeParse(row.spec);
    if (!target || !parsed.success) continue;
    const spec = parsed.data;
    for (const [role, bindings] of [
      ['character', spec.cast],
      ['location', spec.location ? [spec.location] : []],
      ['prop', spec.props],
    ] as const)
      for (const binding of bindings) {
        const source = entities.get(binding.entityId);
        if (source)
          edges.push(projectedCanvasEdge(source, target, 'entity', role));
      }
    if (spec.continuity.mode === 'frame') {
      const versionId = spec.continuity.sourceVersionId;
      const resource = context.resources.find((r) =>
        r.usedIn.some((u) => u.type === 'shot' && u.versionId === versionId)
      );
      const source = assets.find((n) => n.ref?.resourceId === resource?.id);
      if (source)
        edges.push(
          projectedCanvasEdge(source.id, target, 'image', 'continuity')
        );
    }
  }
  const timeline = document.nodes.find((n) => n.type === 'timeline');
  if (timeline)
    for (const clip of context.clips) {
      const source =
        clip.kind === 'shot' && clip.shotId
          ? shots.get(clip.shotId)
          : assets.find((n) =>
              context.resources.some(
                (r) => r.id === n.ref?.resourceId && r.url === clip.resourceUrl
              )
            )?.id;
      if (!source) continue;
      const kind = clip.kind === 'shot' ? 'video' : clip.resourceType;
      if (kind !== 'image' && kind !== 'video' && kind !== 'audio') continue;
      const handle = clip.trackId.endsWith(':bgm')
        ? 'timeline-bgm'
        : clip.trackId.endsWith(':vo')
          ? 'timeline-vo'
          : 'timeline-media';
      edges.push(
        projectedCanvasEdge(source, timeline.id, kind, handle, clip.id)
      );
    }
  return { ...document, edges };
}
