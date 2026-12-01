import { randomUUID } from 'node:crypto';
import {
  lipSyncAudioRequestSql,
  readLipSyncAudioRequest,
  setLipSyncAudioRequestSql,
} from '@/platform/render/lipsync-audio-cache';
import { trustedLipSyncSource } from '@/platform/render/lipsync-input';
import { and, eq, isNull, sql } from 'drizzle-orm';

import { directorShotVersion, mediaAsset } from '@/config/db/schema';
import { md5 } from '@/shared/lib/hash';

import type { RenderDeps } from './render';

/** Owned references only. This is deterministic media processing, not a paid
 * generation. The request key prevents stale tasks replacing a newer request. */
export async function prepareLipSyncAudio(
  deps: RenderDeps,
  versionId: string,
  requestKey: string,
  mediaBase: string
) {
  if (!/^[a-f0-9]{32}$/.test(requestKey)) return { outcome: 'absorbed' };
  const metadata = directorShotVersion.resourceMetadata;
  const current = lipSyncAudioRequestSql(metadata, requestKey);
  const claimId = randomUUID();
  const [version] = await deps.db
    .update(directorShotVersion)
    .set({
      resourceMetadata: setLipSyncAudioRequestSql(
        metadata,
        requestKey,
        sql`${current} || ${JSON.stringify({ status: 'running', claimId, updatedAt: Date.now() })}::jsonb`
      ),
    })
    .where(
      and(
        eq(directorShotVersion.id, versionId),
        isNull(directorShotVersion.deletedAt),
        eq(directorShotVersion.type, 'video'),
        sql`${current}->>'status' = 'queued'`,
        sql`${current}->>'requestKey' = ${requestKey}`
      )
    )
    .returning({
      userId: directorShotVersion.userId,
      sourceUrl: directorShotVersion.resourceUrl,
      metadata: directorShotVersion.resourceMetadata,
    });
  if (!version) return { outcome: 'absorbed' };
  const request = readLipSyncAudioRequest(version.metadata, requestKey);
  const outPath = `${deps.tmpDir}/${versionId}-${requestKey}-${claimId}.mp3`;
  const save = async (value: Record<string, unknown>) => {
    const changed = await deps.db
      .update(directorShotVersion)
      .set({
        resourceMetadata: setLipSyncAudioRequestSql(
          metadata,
          requestKey,
          sql`${JSON.stringify({ ...request, ...value, updatedAt: Date.now() })}::jsonb`
        ),
      })
      .where(
        and(
          eq(directorShotVersion.id, versionId),
          eq(directorShotVersion.userId, version.userId),
          eq(directorShotVersion.resourceUrl, version.sourceUrl),
          isNull(directorShotVersion.deletedAt),
          sql`${current}->>'requestKey' = ${requestKey}`,
          sql`${current}->>'status' = 'running'`,
          sql`${current}->>'claimId' = ${claimId}`
        )
      )
      .returning({ id: directorShotVersion.id });
    return changed.length > 0;
  };
  try {
    if (
      request.sourceUrl !== undefined &&
      request.sourceUrl !== version.sourceUrl
    )
      throw new Error(
        'The picture source changed after dialogue preparation was queued'
      );
    if (!trustedLipSyncSource(version.sourceUrl, mediaBase))
      throw new Error('Untrusted video source');
    const [asset] = await deps.db
      .select()
      .from(mediaAsset)
      .where(
        and(
          eq(mediaAsset.id, String(request.assetId ?? '')),
          eq(mediaAsset.ownerId, version.userId),
          eq(mediaAsset.state, 'STORED')
        )
      )
      .limit(1);
    if (
      !asset ||
      !asset.contentType.startsWith('audio/') ||
      !asset.r2Key.startsWith('gen/') ||
      asset.r2Key.includes('..')
    )
      throw new Error('Audio source is not an owned generated asset');
    const offsetMs = Number(request.offsetMs);
    const durationMs = Number(request.durationMs);
    if (
      !Number.isInteger(offsetMs) ||
      offsetMs < 0 ||
      !Number.isInteger(durationMs) ||
      durationMs < 1 ||
      durationMs > 60_000 ||
      offsetMs >= durationMs
    )
      throw new Error('Invalid audio preparation timing');
    // Use the same historical key function as the caller; changing it would
    // discard reusable preparations already stored in production.
    const expectedKey = md5(
      JSON.stringify([asset.id, version.sourceUrl, offsetMs, durationMs])
    );
    if (expectedKey !== requestKey)
      throw new Error(
        'Audio preparation source does not match its request key'
      );
    const audioUrl = `${mediaBase.replace(/\/$/, '')}/${asset.r2Key}`;
    const probeDuration = async (url: string) => {
      const probe = await deps.run(
        'ffprobe',
        [
          '-v',
          'error',
          '-protocol_whitelist',
          'https,tls,tcp,crypto',
          '-show_entries',
          'format=duration',
          '-of',
          'json',
          url,
        ],
        15_000
      );
      const seconds = Number(JSON.parse(probe.stdout).format?.duration);
      if (probe.code !== 0 || !Number.isFinite(seconds) || seconds <= 0)
        throw new Error('Source duration could not be verified');
      return seconds;
    };
    const audioSeconds = await probeDuration(audioUrl);
    const videoSeconds = await probeDuration(version.sourceUrl);
    if (
      audioSeconds * 1000 + offsetMs > durationMs + 10 ||
      durationMs > videoSeconds * 1000 + 50
    )
      throw new Error(
        'Audio preparation would truncate dialogue or exceed the source shot'
      );
    const result = await deps.run(
      'ffmpeg',
      [
        '-y',
        '-protocol_whitelist',
        'https,tls,tcp,crypto',
        '-i',
        audioUrl,
        '-vn',
        '-af',
        `adelay=${offsetMs}:all=1,apad,atrim=duration=${durationMs / 1000}`,
        '-ar',
        '44100',
        '-ac',
        '1',
        '-c:a',
        'libmp3lame',
        '-b:a',
        '128k',
        outPath,
      ],
      60_000
    );
    if (result.code !== 0) throw new Error('Audio preparation failed');
    const inspected = await deps.run(
      'ffprobe',
      [
        '-v',
        'error',
        '-show_entries',
        'format=duration',
        '-of',
        'json',
        outPath,
      ],
      15_000
    );
    const seconds = Number(JSON.parse(inspected.stdout).format?.duration);
    if (
      inspected.code !== 0 ||
      !Number.isFinite(seconds) ||
      seconds * 1000 < durationMs - 10 ||
      seconds * 1000 > durationMs + 100
    )
      throw new Error('Prepared audio duration failed validation');
    const bytes = await deps.readFile(outPath);
    if (!bytes.byteLength || bytes.byteLength > 5 * 1024 * 1024)
      throw new Error('Prepared audio exceeds the input size limit');
    const key = `director/lipsync-audio/${versionId}/${requestKey}.mp3`;
    const [stillOwned] = await deps.db
      .select({ id: directorShotVersion.id })
      .from(directorShotVersion)
      .where(
        and(
          eq(directorShotVersion.id, versionId),
          eq(directorShotVersion.userId, version.userId),
          eq(directorShotVersion.resourceUrl, version.sourceUrl),
          isNull(directorShotVersion.deletedAt),
          sql`${current}->>'requestKey' = ${requestKey}`,
          sql`${current}->>'status' = 'running'`,
          sql`${current}->>'claimId' = ${claimId}`
        )
      )
      .limit(1);
    if (!stillOwned) return { outcome: 'absorbed' };
    await deps.media.put(key, bytes, 'audio/mpeg');
    const saved = await save({
      status: 'done',
      resourceUrl: `${mediaBase.replace(/\/$/, '')}/${key}`,
      durationSeconds: seconds,
    });
    return { outcome: saved ? 'done' : 'absorbed' };
  } catch (e) {
    const saved = await save({
      status: 'failed',
      error: e instanceof Error ? e.message : 'Audio preparation failed',
    });
    return { outcome: saved ? 'failed' : 'absorbed' };
  } finally {
    await deps.removeFile(outPath).catch(() => undefined);
  }
}
