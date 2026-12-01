import 'server-only';

import { and, asc, desc, eq, isNull, ne, or, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import {
  creativeEntity,
  creativeEntityVersion,
  directorScene,
  directorShot,
  directorShotSpecRevision,
  directorShotVersion,
  directorStory,
  directorStoryEntity,
  job,
} from '@/config/db/schema';
import {
  CreativeEntityVersionSpec,
  DirectorShotSpec,
  DirectorShotSpecInput,
  DirectorShotSpecRevision,
  type DirectorEntityBinding,
  type DirectorReferenceManifest,
} from '@/shared/contracts/director-shot-spec';
import { getUuid } from '@/shared/lib/hash';

import { productionInputHash, ShotSpecError } from './creative-entity-versions';

export { ShotSpecError } from './creative-entity-versions';

async function ownedShot(
  userId: string,
  shotId: string,
  storyId?: string,
  database: any = db(),
  lock = false
) {
  const query = database
    .select({
      id: directorShot.id,
      storyId: directorShot.storyId,
      sceneId: directorShot.sceneId,
      currentSpecRevisionId: directorShot.currentSpecRevisionId,
    })
    .from(directorShot)
    .innerJoin(
      directorScene,
      and(
        eq(directorScene.id, directorShot.sceneId),
        eq(directorScene.userId, directorShot.userId)
      )
    )
    .innerJoin(
      directorStory,
      and(
        eq(directorStory.id, directorShot.storyId),
        eq(directorStory.userId, directorShot.userId)
      )
    )
    .where(
      and(
        eq(directorShot.id, shotId),
        eq(directorShot.userId, userId),
        storyId ? eq(directorShot.storyId, storyId) : undefined,
        isNull(directorShot.deletedAt),
        isNull(directorScene.deletedAt),
        isNull(directorStory.deletedAt)
      )
    )
    .limit(1);
  const [shot] = await (lock ? query.for('share') : query);
  if (!shot)
    throw new ShotSpecError('Shot not found in this story', 'not_found');
  return shot;
}
function contract(
  row: typeof directorShotSpecRevision.$inferSelect
): DirectorShotSpecRevision {
  return DirectorShotSpecRevision.parse({
    ...row,
    createdAt: row.createdAt.getTime(),
  });
}
export async function getDirectorShotSpec(
  userId: string,
  storyId: string,
  shotId: string,
  revisionId?: string
): Promise<DirectorShotSpecRevision | null> {
  const shot = await ownedShot(userId, shotId, storyId);
  const id = revisionId ?? shot.currentSpecRevisionId;
  if (!id) return null;
  const [row] = await db()
    .select()
    .from(directorShotSpecRevision)
    .where(
      and(
        eq(directorShotSpecRevision.id, id),
        eq(directorShotSpecRevision.shotId, shotId),
        eq(directorShotSpecRevision.userId, userId),
        eq(directorShotSpecRevision.storyId, storyId)
      )
    )
    .limit(1);
  if (!row)
    throw new ShotSpecError(
      'Shot specification revision is missing',
      'not_found'
    );
  return contract(row);
}
export async function listDirectorShotSpecs(userId: string, shotId: string) {
  const shot = await ownedShot(userId, shotId);
  const rows = await db()
    .select()
    .from(directorShotSpecRevision)
    .where(
      and(
        eq(directorShotSpecRevision.shotId, shotId),
        eq(directorShotSpecRevision.userId, userId)
      )
    )
    .orderBy(desc(directorShotSpecRevision.revision));
  const versions: DirectorShotSpecRevision[] = rows.map(contract);
  return {
    current: versions.find((v) => v.id === shot.currentSpecRevisionId) ?? null,
    versions,
  };
}

/** Read-only preparation for the shared image form; paid submission revalidates it. */
export async function getDirectorStartingFrameInputs(
  userId: string,
  shotId: string
) {
  const shot = await ownedShot(userId, shotId);
  const revision = await getDirectorShotSpec(userId, shot.storyId, shotId);
  const references = revision
    ? await compileDirectorShotReferences(
        userId,
        shot.storyId,
        shotId,
        revision.spec
      )
    : [];
  return { revision, references };
}

/** A versioned shot keeps the same set contract as the legacy reference lane. */
async function assertSceneLocation(
  userId: string,
  storyId: string,
  sceneId: string,
  shotId: string,
  locationId: string | null,
  database: any
) {
  const [scene] = await database
    .select({ plan: directorScene.productionPlan })
    .from(directorScene)
    .where(and(eq(directorScene.id, sceneId), eq(directorScene.userId, userId)))
    .limit(1);
  const established = new Set<string>();
  if (
    scene?.plan &&
    typeof scene.plan === 'object' &&
    typeof scene.plan.locationAnchorId === 'string'
  )
    established.add(scene.plan.locationAnchorId);
  const specs = await database
    .select({ spec: directorShotSpecRevision.spec })
    .from(directorShot)
    .innerJoin(
      directorShotSpecRevision,
      and(
        eq(directorShotSpecRevision.id, directorShot.currentSpecRevisionId),
        eq(directorShotSpecRevision.userId, userId)
      )
    )
    .where(
      and(
        eq(directorShot.sceneId, sceneId),
        eq(directorShot.userId, userId),
        ne(directorShot.id, shotId),
        isNull(directorShot.deletedAt)
      )
    );
  for (const row of specs) {
    const parsed = DirectorShotSpec.safeParse(row.spec);
    if (parsed.success && parsed.data.location)
      established.add(parsed.data.location.entityId);
  }
  const entities = await database
    .select({
      id: creativeEntity.id,
      kind: creativeEntity.kind,
      refs: creativeEntity.refs,
      thumbUrl: creativeEntity.thumbUrl,
    })
    .from(creativeEntity)
    .innerJoin(
      directorStoryEntity,
      and(
        eq(directorStoryEntity.entityId, creativeEntity.id),
        eq(directorStoryEntity.userId, userId),
        eq(directorStoryEntity.storyId, storyId)
      )
    )
    .where(eq(creativeEntity.userId, userId));
  const locations = entities.filter((entity: any) =>
    ['world', 'background'].includes(entity.kind)
  );
  const frames = await database
    .select({ input: job.input })
    .from(directorShotVersion)
    .innerJoin(
      directorShot,
      and(
        eq(directorShot.id, directorShotVersion.shotId),
        eq(directorShot.userId, userId)
      )
    )
    .leftJoin(job, eq(job.id, directorShotVersion.jobId))
    .where(
      and(
        eq(directorShot.sceneId, sceneId),
        eq(directorShotVersion.userId, userId),
        eq(directorShotVersion.type, 'image'),
        isNull(directorShot.deletedAt),
        isNull(directorShotVersion.deletedAt)
      )
    )
    .orderBy(asc(directorShotVersion.createdAt));
  for (const frame of frames) {
    let input: any;
    try {
      input = JSON.parse(frame.input ?? '{}');
    } catch {
      continue;
    }
    const declared =
      input.toolParams?.directorReferenceManifest?.find(
        (ref: any) => ref.role === 'location'
      )?.entityId ?? input.toolParams?.directorContinuity?.locationId;
    if (typeof declared === 'string') {
      established.add(declared);
      continue;
    }
    const urls = Array.isArray(input.imageUrls) ? input.imageUrls : [];
    const matches = locations.filter((entity: any) => {
      let refs: string[] = [];
      try {
        refs = JSON.parse(entity.refs);
      } catch {
        /* historical malformed refs */
      }
      return urls.includes(entity.thumbUrl ?? refs[0]);
    });
    if (matches.length === 1) established.add(matches[0].id);
  }
  if ([...established].some((id) => id !== locationId))
    throw new ShotSpecError(
      'This scene already uses another location plate. Reuse that location, or create a new scene for the changed set.'
    );
}

/** Resolve immutable references while rechecking current ownership and story attachment. */
export async function compileDirectorShotReferences(
  userId: string,
  storyId: string,
  shotId: string,
  spec: DirectorShotSpec,
  database: any = db(),
  lock = false
): Promise<DirectorReferenceManifest> {
  const shot = await ownedShot(userId, shotId, storyId, database, lock);
  await assertSceneLocation(
    userId,
    storyId,
    shot.sceneId,
    shotId,
    spec.location?.entityId ?? null,
    database
  );
  const bindings: {
    role: 'character' | 'location' | 'prop';
    binding: DirectorEntityBinding;
  }[] = [
    ...spec.cast.map((binding) => ({ role: 'character' as const, binding })),
    ...(spec.location
      ? [{ role: 'location' as const, binding: spec.location }]
      : []),
    ...spec.props.map((binding) => ({ role: 'prop' as const, binding })),
  ];
  if (new Set(bindings.map((x) => x.binding.entityId)).size !== bindings.length)
    throw new ShotSpecError(
      'Each asset needs one unambiguous binding per shot'
    );
  const manifest: DirectorReferenceManifest = [];
  for (const { role, binding } of bindings) {
    const query = database
      .select({
        spec: creativeEntityVersion.spec,
        kind: creativeEntity.kind,
        name: creativeEntity.name,
      })
      .from(creativeEntityVersion)
      .innerJoin(
        creativeEntity,
        and(
          eq(creativeEntity.id, creativeEntityVersion.entityId),
          eq(creativeEntity.userId, creativeEntityVersion.userId)
        )
      )
      .innerJoin(
        directorStoryEntity,
        and(
          eq(directorStoryEntity.entityId, creativeEntity.id),
          eq(directorStoryEntity.userId, userId),
          eq(directorStoryEntity.storyId, storyId)
        )
      )
      .where(
        and(
          eq(creativeEntityVersion.id, binding.entityVersionId),
          eq(creativeEntityVersion.entityId, binding.entityId),
          eq(creativeEntityVersion.userId, userId)
        )
      )
      .limit(1);
    const [row] = await (lock ? query.for('share') : query);
    if (!row)
      throw new ShotSpecError(
        'A versioned reference is missing, not owned, or not attached to this story'
      );
    if (
      (role === 'character' && row.kind !== 'character') ||
      (role === 'location' && !['world', 'background'].includes(row.kind)) ||
      (role === 'prop' && !['object', 'style'].includes(row.kind))
    )
      throw new ShotSpecError('The reference asset has the wrong role');
    const version = CreativeEntityVersionSpec.parse(row.spec);
    const appearance = version.appearances.find(
      (a) => a.id === binding.appearanceId
    );
    if (
      !appearance ||
      new Set(binding.referenceViewIds).size !== binding.referenceViewIds.length
    )
      throw new ShotSpecError(
        'Choose an existing appearance and distinct reference views'
      );
    for (const viewId of binding.referenceViewIds) {
      const view = appearance.referenceViews.find((v) => v.id === viewId);
      if (!view)
        throw new ShotSpecError(
          'A selected reference view is missing from this version'
        );
      manifest.push({
        role,
        entityId: binding.entityId,
        entityVersionId: binding.entityVersionId,
        appearanceId: binding.appearanceId,
        referenceViewId: view.id,
        angle: view.angle,
        url: view.url,
        description: `Name: ${version.identity.name ?? row.name}. ${version.identity.description}. ${version.identity.distinguishingFeatures}. Appearance: ${appearance.name}: ${appearance.description}`,
      });
    }
  }
  if (spec.continuity.mode === 'frame') {
    const query = database
      .select({ url: directorShotVersion.resourceUrl })
      .from(directorShotVersion)
      .innerJoin(
        directorShot,
        and(
          eq(directorShot.id, directorShotVersion.shotId),
          eq(directorShot.userId, userId)
        )
      )
      .where(
        and(
          eq(directorShotVersion.id, spec.continuity.sourceVersionId),
          eq(directorShotVersion.userId, userId),
          eq(directorShotVersion.storyId, storyId),
          eq(directorShotVersion.type, 'image'),
          eq(directorShot.sceneId, shot.sceneId),
          isNull(directorShot.deletedAt),
          isNull(directorShotVersion.deletedAt)
        )
      )
      .limit(1);
    const [frame] = await (lock ? query.for('share') : query);
    if (!frame)
      throw new ShotSpecError(
        'Continuity needs an existing owned image version in this scene'
      );
    manifest.push({
      role: 'continuity',
      sourceVersionId: spec.continuity.sourceVersionId,
      url: frame.url,
    });
  }
  return manifest;
}

export async function saveDirectorShotSpec(
  userId: string,
  shotId: string,
  raw: unknown
): Promise<DirectorShotSpecRevision> {
  const parsed = DirectorShotSpecInput.safeParse(raw);
  if (!parsed.success)
    throw new ShotSpecError(
      parsed.error.issues[0]?.message ?? 'Invalid shot specification'
    );
  const shot = await ownedShot(userId, shotId);
  const { spec, baseRevisionId } = parsed.data;
  const inputHash = productionInputHash(spec);
  return db().transaction(async (tx: any) => {
    // Matches production's story -> run -> shot order (this command has no run).
    const [story] = await tx
      .select({ id: directorStory.id })
      .from(directorStory)
      .where(
        and(
          eq(directorStory.id, shot.storyId),
          eq(directorStory.userId, userId),
          isNull(directorStory.deletedAt)
        )
      )
      .for('share')
      .limit(1);
    if (!story) throw new ShotSpecError('Story not found', 'not_found');
    const [scene] = await tx
      .select({ id: directorScene.id })
      .from(directorScene)
      .where(
        and(
          eq(directorScene.id, shot.sceneId),
          eq(directorScene.userId, userId),
          isNull(directorScene.deletedAt)
        )
      )
      .for('update')
      .limit(1);
    if (!scene) throw new ShotSpecError('Scene not found', 'not_found');
    const [current] = await tx
      .select()
      .from(directorShot)
      .where(
        and(
          eq(directorShot.id, shotId),
          eq(directorShot.userId, userId),
          isNull(directorShot.deletedAt)
        )
      )
      .for('update')
      .limit(1);
    if (!current || current.sceneId !== shot.sceneId)
      throw new ShotSpecError(
        'Shot changed. Reload before saving.',
        'conflict'
      );
    await compileDirectorShotReferences(
      userId,
      shot.storyId,
      shotId,
      spec,
      tx,
      true
    );
    const rows = await tx
      .select()
      .from(directorShotSpecRevision)
      .where(
        and(
          eq(directorShotSpecRevision.shotId, shotId),
          eq(directorShotSpecRevision.userId, userId)
        )
      )
      .orderBy(desc(directorShotSpecRevision.revision));
    const same = rows.find((r: any) => r.inputHash === inputHash);
    if (same && current.currentSpecRevisionId === same.id)
      return contract(same);
    if ((current.currentSpecRevisionId ?? null) !== baseRevisionId)
      throw new ShotSpecError(
        'Shot specification changed. Reload before saving.',
        'conflict'
      );
    const row =
      same ??
      (
        await tx
          .insert(directorShotSpecRevision)
          .values({
            id: `dss_${getUuid()}`,
            userId,
            storyId: shot.storyId,
            shotId,
            revision: (rows[0]?.revision ?? 0) + 1,
            inputHash,
            spec,
          })
          .returning()
      )[0];
    await tx
      .update(directorShot)
      .set({ currentSpecRevisionId: row.id })
      .where(eq(directorShot.id, shotId));
    return contract(row);
  });
}

/** Shared by manual forms, Agent tools and durable production. It never submits or charges. */
export async function prepareDirectorShotGeneration(params: {
  userId: string;
  storyId: string;
  shotId: string;
  tool: string;
  input: Record<string, unknown>;
  inputSchema: { safeParse: (value: unknown) => any };
  referenceImages?: { field: string; max: number };
  shotSpecRevisionId?: string;
}): Promise<{
  input: Record<string, unknown>;
  shotSpecRevisionId: string | null;
  referenceManifest: DirectorReferenceManifest | null;
}> {
  const revision = await getDirectorShotSpec(
    params.userId,
    params.storyId,
    params.shotId,
    params.shotSpecRevisionId
  );
  const input = { ...params.input };
  const supplied =
    input.toolParams && typeof input.toolParams === 'object'
      ? (input.toolParams as Record<string, unknown>)
      : {};
  if (
    Object.prototype.hasOwnProperty.call(
      supplied,
      'directorExpectedShotSpecRevisionId'
    ) &&
    supplied.directorExpectedShotSpecRevisionId !== (revision?.id ?? null)
  ) {
    throw new ShotSpecError(
      'The shot specification changed. Reopen the starting frame form before generating.',
      'conflict'
    );
  }
  const {
    directorShotSpecRevisionId: _untrusted,
    directorReferenceManifest: _manifest,
    ...toolParams
  } = supplied;
  input.toolParams = toolParams;
  if (!revision) {
    if (params.tool === 'create-video') {
      const { prepareDirectorSegmentInput } = await import(
        './director-segment-input'
      );
      const prepared = await prepareDirectorSegmentInput({ ...params, input });
      return {
        input: prepared,
        shotSpecRevisionId: null,
        referenceManifest: null,
      };
    }
    return { input, shotSpecRevisionId: null, referenceManifest: null };
  }
  const spec = revision.spec;
  const manifest = await compileDirectorShotReferences(
    params.userId,
    params.storyId,
    params.shotId,
    spec
  );
  if (params.tool === 'create-image') {
    const repairId = toolParams.directorFrameRepairVersionId;
    if (repairId !== undefined) {
      if (typeof repairId !== 'string' || !repairId)
        throw new ShotSpecError('Choose an owned saved frame to repair.');
      const [source] = await db()
        .select()
        .from(directorShotVersion)
        .where(
          and(
            eq(directorShotVersion.id, repairId),
            eq(directorShotVersion.userId, params.userId),
            eq(directorShotVersion.storyId, params.storyId),
            eq(directorShotVersion.shotId, params.shotId),
            eq(directorShotVersion.type, 'image'),
            eq(directorShotVersion.shotSpecRevisionId, revision.id),
            isNull(directorShotVersion.deletedAt)
          )
        )
        .limit(1);
      if (!source?.resourceUrl)
        throw new ShotSpecError(
          'The repair source must belong to this shot and unchanged specification.'
        );
      manifest.unshift({
        role: 'continuity',
        url: source.resourceUrl,
        sourceVersionId: source.id,
        description:
          'REPAIR BASE: edit this saved starting frame. Preserve correct identity, pose, lighting and composition; change only the reported defects to satisfy the frozen shot requirements. This image may contain defects and is not an approved identity reference.',
      });
    }
    const urls = manifest.map((ref) => ref.url);
    if (
      urls.length &&
      (!params.referenceImages || urls.length > params.referenceImages.max)
    )
      throw new ShotSpecError(
        `This model cannot carry all ${urls.length} required references. Choose a reference-capable model with enough slots.`
      );
    if (params.referenceImages) input[params.referenceImages.field] = urls;
    input.aspectRatio = spec.aspectRatio;
    const frameState = spec.initialState ?? spec.action;
    // The run input already starts with the frozen state. Keep only additional
    // rework observations instead of repeating the entire state twice.
    const submitted = typeof input.prompt === 'string' ? input.prompt : '';
    const extraPrompt =
      submitted === spec.action || submitted === frameState
        ? ''
        : submitted.startsWith(`${frameState}\n`)
          ? submitted.slice(frameState.length).trim()
          : submitted;
    const references = manifest.map((ref, i) => {
      const purpose =
        ref.role === 'character'
          ? 'Use for this character identity and selected wardrobe only, not pose, crop or background.'
          : ref.role === 'location'
            ? 'Use for set design, materials and spatial continuity only. Reframe for this shot; do not copy the reference camera view or put the whole set into a close-up.'
            : ref.role === 'prop'
              ? 'Use for this prop design and materials only.'
              : 'Use for scene continuity; follow the new shot framing below.';
      return `Image ${i + 1} (${ref.role}): ${ref.description ?? ''} ${purpose}`;
    });
    input.prompt = [
      repairId
        ? 'Edit Image 1, the saved starting frame, to correct the specified defects. The remaining images are identity, wardrobe and set references, not additional output panels. Preserve everything already correct. Mandatory written requirements and character references take precedence over defects in Image 1. Return one repaired cinematic frame, never a collage.'
        : 'Create one cinematic starting-frame image, not a collage. References guide identity and design; the shot below determines composition. Written appearance requirements override contradictory reference details. Show only the initial still moment, before subsequent video actions.',
      ...references,
      extraPrompt,
      `SHOT — ${spec.aspectRatio}. Framing: ${spec.camera.framing}. Camera angle: ${spec.camera.angle}.`,
      `INITIAL STILL STATE — ${frameState}`,
    ]
      .filter(Boolean)
      .join('\n');
  } else if (
    params.tool === 'animate-video' ||
    params.tool === 'create-video'
  ) {
    const url = Array.isArray(input.imageUrls)
      ? input.imageUrls[0]
      : input.imageUrl;
    if (typeof url !== 'string')
      throw new ShotSpecError(
        'Generate and select a starting frame for this shot specification before video'
      );
    const [frame] = await db()
      .select({ id: directorShotVersion.id })
      .from(directorShotVersion)
      .where(
        and(
          eq(directorShotVersion.userId, params.userId),
          eq(directorShotVersion.shotId, params.shotId),
          eq(directorShotVersion.type, 'image'),
          eq(directorShotVersion.resourceUrl, url),
          eq(directorShotVersion.shotSpecRevisionId, revision.id),
          isNull(directorShotVersion.deletedAt)
        )
      )
      .limit(1);
    if (!frame)
      throw new ShotSpecError(
        'The starting frame does not belong to this shot specification. Generate or select its matching frame.'
      );
    input.aspectRatio = spec.aspectRatio;
    input.prompt = `${typeof input.prompt === 'string' ? input.prompt : ''}\nPreserve this shot specification: ${JSON.stringify({ action: spec.action, camera: spec.camera, cast: spec.cast })}`;
  } else {
    // Transforming old footage must never relabel it as a new specification.
    const url =
      typeof input.videoUrl === 'string'
        ? input.videoUrl
        : typeof input.imageUrl === 'string'
          ? input.imageUrl
          : Array.isArray(input.imageUrls)
            ? input.imageUrls[0]
            : undefined;
    if (typeof url !== 'string')
      throw new ShotSpecError(
        'This shot operation requires a source produced for the current specification'
      );
    const sourceId =
      typeof toolParams.directorPictureSourceVersionId === 'string'
        ? toolParams.directorPictureSourceVersionId
        : typeof toolParams.directorSourceVersionId === 'string'
          ? toolParams.directorSourceVersionId
          : null;
    const [source] = await db()
      .select({
        id: directorShotVersion.id,
        url: directorShotVersion.resourceUrl,
        metadata: directorShotVersion.resourceMetadata,
      })
      .from(directorShotVersion)
      .where(
        and(
          eq(directorShotVersion.userId, params.userId),
          eq(directorShotVersion.shotId, params.shotId),
          eq(directorShotVersion.shotSpecRevisionId, revision.id),
          isNull(directorShotVersion.deletedAt),
          sourceId
            ? eq(directorShotVersion.id, sourceId)
            : or(
                eq(directorShotVersion.resourceUrl, url),
                sql`${directorShotVersion.resourceMetadata}->'lipsyncInput'->>'resourceUrl' = ${url}`
              )
        )
      )
      .limit(1);
    const prepared = (source?.metadata as any)?.lipsyncInput;
    if (
      !source ||
      (source.url !== url &&
        !(
          prepared?.status === 'done' &&
          prepared.sourceUrl === source.url &&
          prepared.resourceUrl === url
        ))
    )
      throw new ShotSpecError(
        'The source belongs to an older or different shot specification. Select footage produced for this specification before modifying it.'
      );
    toolParams.directorPictureSourceVersionId = source.id;
  }
  input.toolParams = {
    ...toolParams,
    directorStoryId: params.storyId,
    directorShotId: params.shotId,
    directorShotSpecRevisionId: revision.id,
    directorReferenceManifest: manifest,
  };
  const checked = params.inputSchema.safeParse(input);
  if (!checked.success)
    throw new ShotSpecError(
      checked.error.issues[0]?.message ??
        'The selected model does not support this shot'
    );
  return {
    input: checked.data,
    shotSpecRevisionId: revision.id,
    referenceManifest: manifest,
  };
}
