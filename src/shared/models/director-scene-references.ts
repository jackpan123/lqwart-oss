import 'server-only';

import { and, asc, eq, isNull } from 'drizzle-orm';

import { db } from '@/core/db';
import { directorShot, directorShotVersion, job } from '@/config/db/schema';

import { listStoryEntities } from './creative-entity';
import {
  compileDirectorShotReferences,
  getDirectorShotSpec,
  ShotSpecError,
} from './director-shot-spec';

/** Reuse the scene's existing location plate and a neighboring starting frame.
 * This preserves concrete references; it is not a visual-quality verdict. */
export async function resolveDirectorFrameReferences(
  userId: string,
  storyId: string,
  shotId: string | undefined,
  requestedIds: string[],
  continuityShotId?: string
): Promise<
  | { ok: false; message: string }
  | {
      ok: true;
      urls: string[];
      anchorIds: string[];
      locationId: string | null;
      continuityVersionId: string | null;
    }
> {
  if (shotId) {
    try {
      const revision = await getDirectorShotSpec(userId, storyId, shotId);
      if (revision) {
        const manifest = await compileDirectorShotReferences(
          userId,
          storyId,
          shotId,
          revision.spec
        );
        return {
          ok: true,
          urls: manifest.map((ref) => ref.url),
          anchorIds: [
            ...new Set(
              manifest.flatMap((ref) => (ref.entityId ? [ref.entityId] : []))
            ),
          ],
          locationId: revision.spec.location?.entityId ?? null,
          continuityVersionId:
            revision.spec.continuity.mode === 'frame'
              ? revision.spec.continuity.sourceVersionId
              : null,
        };
      }
    } catch (err) {
      if (err instanceof ShotSpecError)
        return { ok: false, message: err.message };
      throw err;
    }
  }
  const entities = (await listStoryEntities(userId, storyId)) ?? [];
  const byId = new Map(entities.map((entity) => [entity.id, entity]));
  const refOf = (entity: (typeof entities)[number]) =>
    entity.thumbUrl ?? entity.refs[0];
  const ids = [...new Set(requestedIds)];
  if (ids.some((id) => !byId.has(id) || !refOf(byId.get(id)!)))
    return {
      ok: false,
      message:
        'A requested character/location reference is missing or belongs to another story. Use list_anchors and reuse an existing attached reference before generating.',
    };
  let locationId: string | null = null;
  let continuityVersionId: string | null = null;
  let continuityUrl: string | undefined;
  if (shotId) {
    const [shot] = await db()
      .select()
      .from(directorShot)
      .where(
        and(
          eq(directorShot.id, shotId),
          eq(directorShot.userId, userId),
          eq(directorShot.storyId, storyId),
          isNull(directorShot.deletedAt)
        )
      )
      .limit(1);
    if (!shot)
      return { ok: false, message: 'The target shot is not in this story.' };
    const frames = (await db()
      .select({
        id: directorShotVersion.id,
        shotId: directorShot.id,
        order: directorShot.sortOrder,
        url: directorShotVersion.resourceUrl,
        input: job.input,
      })
      .from(directorShotVersion)
      .innerJoin(directorShot, eq(directorShotVersion.shotId, directorShot.id))
      .leftJoin(job, eq(directorShotVersion.jobId, job.id))
      .where(
        and(
          eq(directorShotVersion.userId, userId),
          eq(directorShot.userId, userId),
          eq(directorShot.sceneId, shot.sceneId),
          eq(directorShotVersion.type, 'image'),
          isNull(directorShotVersion.deletedAt),
          isNull(directorShot.deletedAt)
        )
      )
      .orderBy(asc(directorShotVersion.createdAt))) as {
      id: string;
      shotId: string;
      order: string;
      url: string;
      input: string | null;
    }[];
    const locations = entities.filter(
      (entity) => entity.kind === 'world' || entity.kind === 'background'
    );
    const requestedLocations = locations.filter((entity) =>
      ids.includes(entity.id)
    );
    if (requestedLocations.length > 1)
      return {
        ok: false,
        message:
          'A shot needs one location plate. Separate different sets into different scenes.',
      };
    // First existing location reference establishes the set. Historical jobs
    // already carry imageUrls, so this also recovers references from older films.
    for (const frame of frames) {
      let input: Record<string, any>;
      try {
        input = JSON.parse(frame.input ?? '{}');
      } catch {
        continue;
      }
      const references = Array.isArray(input.imageUrls) ? input.imageUrls : [];
      const matched = locations.filter((entity) =>
        references.includes(refOf(entity))
      );
      if (matched.length === 1) {
        locationId = matched[0].id;
        break;
      }
    }
    if (
      locationId &&
      requestedLocations.length &&
      requestedLocations[0].id !== locationId
    )
      return {
        ok: false,
        message:
          'This scene already uses another location plate. Reuse that location, or create a new scene for the changed set; no generation was submitted.',
      };
    locationId ??=
      requestedLocations[0]?.id ??
      (locations.length === 1 ? locations[0].id : null);
    if (locations.length && !locationId)
      return {
        ok: false,
        message:
          'Choose the existing location anchor for this scene from list_anchors. Multiple sets are available; do not guess or generate another location.',
      };
    if (locationId && !ids.includes(locationId)) ids.push(locationId);
    const candidateShots = frames.filter((frame) =>
      continuityShotId
        ? frame.shotId === continuityShotId
        : frame.shotId !== shotId && frame.order < shot.sortOrder
    );
    candidateShots.sort((a, b) =>
      a.order === b.order ? 0 : a.order < b.order ? -1 : 1
    );
    const neighbor = candidateShots.at(-1);
    if (continuityShotId && !neighbor)
      return {
        ok: false,
        message:
          'continuityShotId needs an existing starting frame in the same scene. Reuse that frame rather than regenerating it.',
      };
    continuityVersionId = neighbor?.id ?? null;
    continuityUrl = neighbor?.url;
  } else if (continuityShotId) {
    return {
      ok: false,
      message: 'A continuity reference requires a target shotId.',
    };
  }
  const urls = [
    ...new Set([
      ...ids.map((id) => refOf(byId.get(id)!)),
      ...(continuityUrl ? [continuityUrl] : []),
    ]),
  ];
  if (urls.length > 8)
    return {
      ok: false,
      message:
        'Too many references: keep the scene location, appearing characters, and only essential props (8 images maximum).',
    };
  /*
   * 场景的多视角图(add_anchor_views 挂在主图之后的第二张)紧跟场景主图带上:
   * 同一个场景从别的机位看是什么样,是换机位镜头保持布景一致的关键。只给
   * 场景加 —— 一镜只绑一个场景,名额可控;放不下(已满 8 张)就不带,不因
   * 多视角让出图失败。
   */
  const location = locationId ? byId.get(locationId) : undefined;
  const locationMain = location ? refOf(location) : undefined;
  /* 只认 view_refs 标记(0146),不按 refs 顺序猜:重拍主图后第二张是旧主图。 */
  const multiView = location?.viewRefs?.multi_view;
  if (
    multiView &&
    locationMain &&
    !urls.includes(multiView) &&
    urls.length < 8
  ) {
    urls.splice(urls.indexOf(locationMain) + 1, 0, multiView);
  }
  return { ok: true, urls, anchorIds: ids, locationId, continuityVersionId };
}
