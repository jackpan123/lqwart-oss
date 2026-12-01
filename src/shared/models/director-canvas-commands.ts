import 'server-only';

import { stableStringify } from '@/platform/kernel/ids';
import { and, eq, inArray, isNull } from 'drizzle-orm';

import { db } from '@/core/db';
import {
  directorCanvasDocument,
  directorStory,
  mediaAsset,
} from '@/config/db/schema';
import { assetUrl } from '@/shared/blocks/image-suite/asset-url';
import type { DirectorClipCreateInput } from '@/shared/contracts/director';
import {
  CanvasCommand,
  CanvasDocument,
  type CanvasNode,
} from '@/shared/contracts/director-canvas';
import { getUuid } from '@/shared/lib/hash';

import { getDirectorCanvas, saveDirectorCanvas } from './director-canvas';
import {
  readCanvasContext,
  resolveCanvasResource,
  type CanvasContext,
} from './director-canvas-context';
import { CanvasError } from './director-canvas-graph';
import { createDirectorClip } from './director-clip';
import { importDirectorStoryResources } from './director-resources';
import { saveDirectorShotSpec } from './director-shot-spec';

/** Canvas commands delegate business writes; they never store a second binding/clip. */
export async function commandDirectorCanvas(
  userId: string,
  storyId: string,
  raw: unknown,
  owner: { ownerType: 'user' | 'organization'; ownerId: string }
) {
  const parsed = CanvasCommand.safeParse(raw);
  if (!parsed.success) throw new CanvasError('Invalid canvas command');
  const command = parsed.data;
  const snapshot = await getDirectorCanvas(userId, storyId);
  const context = await readCanvasContext(userId, storyId);
  if (command.action === 'import-input-assets') {
    // Existing own library selection is explicit import consent. Arbitrary R2 URLs
    // without an asset ownership row are never treated as owned uploads.
    const remaining = command.urls.filter(
      (url) => !context.allowedUrls.has(url)
    );
    if (!remaining.length) return snapshot;
    const base = assetUrl('__canvas_source__')?.replace(
      /__canvas_source__$/,
      ''
    );
    if (!base || remaining.some((url) => !url.startsWith(base)))
      throw new CanvasError(
        'Media must be uploaded to your asset library first'
      );
    const keys = remaining.map((url) => url.slice(base.length));
    const candidates: { id: string; r2Key: string }[] = await db()
      .select({ id: mediaAsset.id, r2Key: mediaAsset.r2Key })
      .from(mediaAsset)
      .where(
        and(
          eq(mediaAsset.ownerType, owner.ownerType),
          eq(mediaAsset.ownerId, owner.ownerId),
          eq(mediaAsset.state, 'STORED'),
          inArray(mediaAsset.r2Key, keys)
        )
      );
    const matches = remaining.map((url) =>
      candidates.find((row) => assetUrl(row.r2Key) === url)
    );
    if (matches.some((row) => !row))
      throw new CanvasError(
        'Upload this media through the asset library before using it on the canvas.'
      );
    const outcome = await importDirectorStoryResources(
      userId,
      storyId,
      matches.map((row) => row!.id),
      undefined,
      { ownerId: owner.ownerId }
    );
    if (!outcome || outcome.skipped.length)
      throw new CanvasError('Some selected media could not be imported');
    return getDirectorCanvas(userId, storyId);
  }
  if (command.action === 'select-candidate') {
    if (snapshot.revision !== command.expectedRevision)
      throw new CanvasError(
        'Canvas changed. Reload before selecting a candidate.',
        'conflict'
      );
    const node = snapshot.document.nodes.find((n) => n.id === command.nodeId);
    if (!node || node.type !== 'asset')
      throw new CanvasError('Media node not found');
    const resource = resolveCanvasResource(context, command.resourceId);
    if (
      resource.status !== 'completed' ||
      !resource.url ||
      resource.kind !== node.data.mediaKind
    )
      throw new CanvasError(
        'Choose a completed candidate of the same media kind'
      );
    // Existing asset nodes may choose imported media, but cannot steal the job
    // history of another node merely by guessing an asset ID.
    if (resource.canvasNodeId && resource.canvasNodeId !== node.id)
      throw new CanvasError(
        'This candidate belongs to another node. Add it as a separate source node instead.'
      );
    node.ref = { resourceId: resource.id };
    return saveDirectorCanvas(userId, storyId, {
      expectedRevision: command.expectedRevision,
      document: snapshot.document,
    });
  }
  if (command.action === 'add-to-timeline') {
    await addCanvasTimelineClip(userId, storyId, command, context);
    return getDirectorCanvas(userId, storyId);
  }
  const source = snapshot.document.nodes.find(
    (n) => n.id === command.sourceNodeId
  );
  if (snapshot.revision !== command.expectedRevision)
    throw new CanvasError(
      'The canvas selection changed. Reload before applying this action.',
      'conflict'
    );
  if (!source) throw new CanvasError('Source node not found');
  if (command.action === 'bind-shot-reference') {
    const target = snapshot.document.nodes.find(
      (n) => n.id === command.targetNodeId
    );
    if (!target || target.type !== 'shot')
      throw new CanvasError('Target shot not found');
    if (source.type === 'entity') {
      const bindings = [
        ...command.spec.cast,
        ...command.spec.props,
        ...(command.spec.location ? [command.spec.location] : []),
      ];
      if (!bindings.some((b) => b.entityId === source.ref.entityId))
        throw new CanvasError(
          'The selected entity is missing from the shot specification'
        );
    } else if (source.type === 'asset' && source.ref) {
      const resource = resolveCanvasResource(context, source.ref.resourceId);
      const continuity = command.spec.continuity;
      if (
        resource.kind !== 'image' ||
        continuity.mode !== 'frame' ||
        !resource.usedIn.some(
          (u) => u.type === 'shot' && u.versionId === continuity.sourceVersionId
        )
      )
        throw new CanvasError(
          'Continuity needs an existing shot image version. Use the shot editor to select one.'
        );
    } else throw new CanvasError('Choose an entity or a shot image version');
    await saveDirectorShotSpec(userId, target.ref.shotId, {
      baseRevisionId: command.baseShotSpecRevisionId,
      spec: command.spec,
    });
    return getDirectorCanvas(userId, storyId);
  }
  throw new CanvasError('Unsupported canvas command');
}

function timelineInput(
  source: CanvasNode,
  command: Extract<CanvasCommand, { action: 'add-to-timeline' }>,
  context: CanvasContext
): DirectorClipCreateInput {
  if (source.type === 'shot') {
    if (command.track !== 'video')
      throw new CanvasError('Shots belong on the video track');
    return {
      track: 'video',
      kind: 'shot',
      shotId: source.ref.shotId,
      timelineStartMs: command.startMs,
      speed: 1,
      volume: 1,
    };
  } else {
    if (source.type !== 'asset' || !source.ref)
      throw new CanvasError('Select a completed media candidate first');
    const resource = resolveCanvasResource(context, source.ref.resourceId);
    if (!resource.url || resource.status !== 'completed')
      throw new CanvasError('Media is not complete');
    if ((command.track === 'video') === (resource.kind === 'audio'))
      throw new CanvasError('Media kind does not match the timeline track');
    const durationMs = command.durationMs ?? resource.durationMs ?? undefined;
    if (resource.kind === 'image' && !command.durationMs)
      throw new CanvasError(
        'Choose an explicit hold duration for a still image'
      );
    if (resource.durationMs && durationMs && durationMs > resource.durationMs)
      throw new CanvasError('Clip duration exceeds the actual media duration');
    return {
      track: command.track,
      kind: 'resource',
      resourceUrl: resource.url,
      resourceType: resource.kind,
      timelineStartMs: command.startMs,
      durationMs,
      speed: 1,
      volume: 1,
    };
  }
}

/** Free domain command receipt and clip insertion commit together under document CAS. */
async function addCanvasTimelineClip(
  userId: string,
  storyId: string,
  command: Extract<CanvasCommand, { action: 'add-to-timeline' }>,
  context: CanvasContext
) {
  const hash = stableStringify(command);
  await db().transaction(async (tx: any) => {
    const [story] = await tx
      .select({ id: directorStory.id })
      .from(directorStory)
      .where(
        and(
          eq(directorStory.id, storyId),
          eq(directorStory.userId, userId),
          isNull(directorStory.deletedAt)
        )
      )
      .for('update');
    if (!story) throw new CanvasError('Story not found', 'not_found');
    const [row]: (typeof directorCanvasDocument.$inferSelect)[] = await tx
      .select()
      .from(directorCanvasDocument)
      .where(eq(directorCanvasDocument.storyId, storyId))
      .for('update');
    if (!row) throw new CanvasError('Canvas not found', 'not_found');
    const commands = row.commands as Record<
      string,
      { hash: string; clipId: string }
    >;
    if (commands[command.requestKey]) {
      if (commands[command.requestKey].hash !== hash)
        throw new CanvasError(
          'This request key already identifies a different timeline action',
          'conflict'
        );
      return;
    }
    if (row.revision !== command.expectedRevision)
      throw new CanvasError(
        'The canvas selection changed. Reload before adding the clip.',
        'conflict'
      );
    const source = CanvasDocument.parse(row.document).nodes.find(
      (n) => n.id === command.sourceNodeId
    );
    if (!source) throw new CanvasError('Source node not found');
    const clipId = await createDirectorClip(
      userId,
      storyId,
      timelineInput(source, command, context),
      { database: tx, clipId: `dcl_${getUuid()}` }
    );
    if (!clipId)
      throw new CanvasError('The timeline could not accept this clip');
    commands[command.requestKey] = { hash, clipId };
    await tx
      .update(directorCanvasDocument)
      .set({ commands, revision: row.revision + 1, updatedAt: new Date() })
      .where(eq(directorCanvasDocument.storyId, storyId));
  });
}
