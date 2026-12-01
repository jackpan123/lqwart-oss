/** Recover the picture source before replacing dialogue. Muting a clip does not
 * remove a previous line's mouth performance; duplicated versions can also lose
 * jobId, so their owned media_asset remains the provenance authority. */
import 'server-only';

import { and, eq, isNull, or, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import { directorShotVersion, job, mediaAsset } from '@/config/db/schema';

export interface DirectorLipSyncSourceVersion {
  id: string;
  type: string;
  source: string;
  resourceUrl: string;
  resourceMetadata: unknown;
  jobId: string | null;
}

interface SourceJob {
  id: string;
  capability: string;
  input: unknown;
}

export interface DirectorLipSyncSourceLookup {
  versionById(id: string): Promise<DirectorLipSyncSourceVersion | null>;
  versionByUrl(url: string): Promise<DirectorLipSyncSourceVersion | null>;
  jobForVersion(
    version: DirectorLipSyncSourceVersion
  ): Promise<SourceJob | null>;
  isOwnUrl(url: string): boolean;
}

export type DirectorLipSyncSourceResult =
  | {
      ok: true;
      activeVersionId: string;
      source: DirectorLipSyncSourceVersion;
      strippedLipSyncJobIds: string[];
    }
  | {
      ok: false;
      code: 'not_found' | 'unknown_lineage' | 'invalid_lineage';
      message: string;
    };

const recordOf = (value: unknown): Record<string, unknown> => {
  if (typeof value === 'string') {
    try {
      return recordOf(JSON.parse(value));
    } catch {
      return {};
    }
  }
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
};

/** A preparation is accepted only when the owned version's saved receipt binds
 * both its source and output. Never infer ownership from a /gen/{jobId} path. */
function versionHasUrl(
  version: DirectorLipSyncSourceVersion,
  url: string
): boolean {
  if (version.resourceUrl === url) return true;
  const prepared = recordOf(recordOf(version.resourceMetadata).lipsyncInput);
  return (
    prepared.status === 'done' &&
    prepared.sourceUrl === version.resourceUrl &&
    prepared.resourceUrl === url
  );
}

/** Kept independent of storage so the historical duplicate + stacked-lip-sync
 * failure can be reproduced without sending another paid generation. */
export async function traceDirectorLipSyncSource(
  active: DirectorLipSyncSourceVersion,
  lookup: DirectorLipSyncSourceLookup
): Promise<DirectorLipSyncSourceResult> {
  const seen = new Set<string>();
  const stripped: string[] = [];
  const invalid = (message: string): DirectorLipSyncSourceResult => ({
    ok: false,
    code: 'invalid_lineage',
    message,
  });
  let current = active;
  for (let depth = 0; depth < 16; depth += 1) {
    if (seen.has(current.id))
      return invalid(
        'Lip-sync source history contains a cycle; no generation was submitted.'
      );
    seen.add(current.id);
    if (!lookup.isOwnUrl(current.resourceUrl))
      return invalid('Lip-sync source history must remain on owned media.');
    const sourceJob = await lookup.jobForVersion(current);
    if (!sourceJob) {
      // A copied generated version is not an uploaded clean plate merely because
      // its unique jobId was intentionally omitted by duplicateDirectorShot.
      if (current.source === 'generated' || current.jobId)
        return {
          ok: false,
          code: 'unknown_lineage',
          message:
            'This generated version has no recoverable source history. Choose its original footage before replacing dialogue.',
        };
      return {
        ok: true,
        activeVersionId: active.id,
        source: current,
        strippedLipSyncJobIds: stripped,
      };
    }
    const input = recordOf(sourceJob.input);
    const isLipSync =
      sourceJob.capability === 'video.lipsync' || input.tool === 'lip-sync';
    if (!isLipSync) {
      // Do not rewind I2V, crops, upscales or other non-lip-sync operations merely
      // because they have a source URL. Their framing/timing is part of the cut.
      return {
        ok: true,
        activeVersionId: active.id,
        source: current,
        strippedLipSyncJobIds: stripped,
      };
    }
    stripped.push(sourceJob.id);
    const params = recordOf(input.toolParams);
    // SourceVersionId is also the activation CAS token. New jobs record the
    // actual picture separately when replacing dialogue on a derived version.
    const sourceVersionId =
      typeof params.directorPictureSourceVersionId === 'string'
        ? params.directorPictureSourceVersionId
        : typeof params.directorSourceVersionId === 'string'
          ? params.directorSourceVersionId
          : null;
    const url =
      typeof input.videoUrl === 'string'
        ? input.videoUrl
        : typeof input.imageUrl === 'string'
          ? input.imageUrl
          : null;
    if (!url || !lookup.isOwnUrl(url))
      return invalid(
        'A previous lip-sync job has no owned picture source; select the original footage.'
      );
    // Both facts must agree. A stale sourceVersionId must not silently override
    // the actual URL sent to the provider (or vice versa).
    const previous = sourceVersionId
      ? await lookup.versionById(sourceVersionId)
      : await lookup.versionByUrl(url);
    if (!previous || !versionHasUrl(previous, url))
      return invalid(
        'The previous lip-sync source version and media do not match, or are no longer available. No generation was submitted.'
      );
    current = previous;
  }
  return invalid(
    'Lip-sync source history exceeds the safe traversal limit; select the original footage.'
  );
}

/** All provenance reads are scoped to the caller, including asset/job fallback
 * for duplicates and matching prepared media. This does not mutate the active
 * version: the caller must still compare-and-set against activeVersionId. */
export async function resolveDirectorLipSyncSource(params: {
  userId: string;
  versionId: string;
}): Promise<DirectorLipSyncSourceResult> {
  const mediaBase = (process.env.NEXT_PUBLIC_MEDIA_BASE_URL ?? '').replace(
    /\/$/,
    ''
  );
  const isOwnUrl = (url: string) =>
    Boolean(mediaBase) && url.startsWith(`${mediaBase}/`);
  const selection = {
    id: directorShotVersion.id,
    type: directorShotVersion.type,
    source: directorShotVersion.source,
    resourceUrl: directorShotVersion.resourceUrl,
    resourceMetadata: directorShotVersion.resourceMetadata,
    jobId: directorShotVersion.jobId,
  };
  const versionById = async (id: string) => {
    const [version] = await db()
      .select(selection)
      .from(directorShotVersion)
      .where(
        and(
          eq(directorShotVersion.id, id),
          eq(directorShotVersion.userId, params.userId),
          isNull(directorShotVersion.deletedAt)
        )
      )
      .limit(1);
    return version ?? null;
  };
  const lookup: DirectorLipSyncSourceLookup = {
    isOwnUrl,
    versionById,
    async versionByUrl(url) {
      if (!isOwnUrl(url)) return null;
      const [version] = await db()
        .select(selection)
        .from(directorShotVersion)
        .where(
          and(
            eq(directorShotVersion.userId, params.userId),
            isNull(directorShotVersion.deletedAt),
            or(
              eq(directorShotVersion.resourceUrl, url),
              sql`${directorShotVersion.resourceMetadata}->'lipsyncInput'->>'resourceUrl' = ${url}`
            )
          )
        )
        .limit(1);
      return version && versionHasUrl(version, url) ? version : null;
    },
    async jobForVersion(version) {
      let jobId = version.jobId;
      if (!jobId && isOwnUrl(version.resourceUrl)) {
        const [asset] = await db()
          .select({ jobId: mediaAsset.jobId })
          .from(mediaAsset)
          .leftJoin(job, eq(job.id, mediaAsset.jobId))
          .where(
            and(
              eq(
                mediaAsset.r2Key,
                version.resourceUrl.slice(mediaBase.length + 1)
              ),
              or(
                and(
                  eq(mediaAsset.ownerType, 'user'),
                  eq(mediaAsset.ownerId, params.userId)
                ),
                eq(job.createdByUserId, params.userId)
              ),
              eq(mediaAsset.state, 'STORED')
            )
          )
          .limit(1);
        jobId = asset?.jobId ?? null;
      }
      if (!jobId) return null;
      const [sourceJob] = await db()
        .select({ id: job.id, capability: job.capability, input: job.input })
        .from(job)
        .where(and(eq(job.id, jobId), eq(job.createdByUserId, params.userId)))
        .limit(1);
      return sourceJob ?? null;
    },
  };
  const active = await versionById(params.versionId);
  if (!active)
    return {
      ok: false,
      code: 'not_found',
      message: 'The owned source version is no longer available.',
    };
  return traceDirectorLipSyncSource(active, lookup);
}
