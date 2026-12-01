import {
  isKlingLipSyncSize,
  klingLipSyncSize,
  trustedLipSyncSource,
} from '@/platform/render/lipsync-input';
import { and, eq, isNull, sql } from 'drizzle-orm';

import { directorShotVersion } from '@/config/db/schema';

import type { RenderDeps } from './render';

type Probe = {
  streams?: { width?: number; height?: number }[];
  format?: { duration?: string };
};

async function probe(deps: RenderDeps, url: string, local = false) {
  const result = await deps.run(
    'ffprobe',
    [
      '-v',
      'error',
      ...(!local ? ['-protocol_whitelist', 'https,tls,tcp,crypto'] : []),
      '-select_streams',
      'v:0',
      '-show_entries',
      'stream=width,height:format=duration',
      '-of',
      'json',
      url,
    ],
    30_000
  );
  if (result.code !== 0)
    throw new Error('Cannot inspect lip-sync source video');
  const data = JSON.parse(result.stdout) as Probe;
  const width = Number(data.streams?.[0]?.width);
  const height = Number(data.streams?.[0]?.height);
  const duration = Number(data.format?.duration);
  if (
    ![width, height, duration].every(
      (value) => Number.isFinite(value) && value > 0
    )
  )
    throw new Error('Lip-sync source metadata is incomplete');
  return { width, height, duration };
}

/** OIDC-only task. References a user's persisted version, never an arbitrary URL.
 * CAS claim absorbs duplicate delivery; retries reuse the deterministic R2 key.
 * Source footage and the active version pointer remain unchanged.
 */
export async function prepareLipSyncInput(
  deps: RenderDeps,
  versionId: string,
  mediaBase: string
) {
  const [version] = await deps.db
    .update(directorShotVersion)
    .set({
      resourceMetadata: sql`jsonb_set(coalesce(${directorShotVersion.resourceMetadata}, '{}'::jsonb), '{lipsyncInput,status}', '"running"'::jsonb)`,
    })
    .where(
      and(
        eq(directorShotVersion.id, versionId),
        isNull(directorShotVersion.deletedAt),
        eq(directorShotVersion.type, 'video'),
        sql`${directorShotVersion.resourceMetadata}->'lipsyncInput'->>'status' = 'queued'`
      )
    )
    .returning({ sourceUrl: directorShotVersion.resourceUrl });
  if (!version) return { outcome: 'absorbed' };
  const outPath = `${deps.tmpDir}/${versionId}-kling-input.mp4`;
  const save = async (value: Record<string, unknown>) =>
    deps.db
      .update(directorShotVersion)
      .set({
        resourceMetadata: sql`jsonb_set(coalesce(${directorShotVersion.resourceMetadata}, '{}'::jsonb), '{lipsyncInput}', ${JSON.stringify({ ...value, sourceUrl: version.sourceUrl, updatedAt: Date.now() })}::jsonb)`,
      })
      .where(
        and(
          eq(directorShotVersion.id, versionId),
          isNull(directorShotVersion.deletedAt)
        )
      );
  try {
    if (!trustedLipSyncSource(version.sourceUrl, mediaBase))
      throw new Error(
        'Lip-sync preparation requires a video on our media domain'
      );
    const source = await probe(deps, version.sourceUrl);
    if (source.duration < 2 || source.duration > 10.05)
      throw new Error(
        'Kling lip-sync requires a source video between 2 and 10 seconds'
      );
    const size = klingLipSyncSize(source.width, source.height);
    const result = await deps.run(
      'ffmpeg',
      [
        '-y',
        '-protocol_whitelist',
        'https,tls,tcp,crypto',
        '-i',
        version.sourceUrl,
        '-map',
        '0:v:0',
        '-an',
        // Generators can append one frame past the advertised 10 seconds.
        // Keep that rounding tolerance out of Kling's hard duration envelope.
        '-t',
        String(Math.min(10, source.duration)),
        '-vf',
        `scale=${size.width}:${size.height}:force_original_aspect_ratio=decrease,pad=${size.width}:${size.height}:(ow-iw)/2:(oh-ih)/2,setsar=1`,
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '18',
        '-pix_fmt',
        'yuv420p',
        '-movflags',
        '+faststart',
        outPath,
      ],
      120_000
    );
    if (result.code !== 0)
      throw new Error(
        `Lip-sync preparation failed: ${result.stderrTail.slice(-200)}`
      );
    const output = await probe(deps, outPath, true);
    if (
      !isKlingLipSyncSize(output.width, output.height) ||
      Math.abs(output.duration - source.duration) > 0.05
    )
      throw new Error(
        'Prepared video changed the source duration or has unsupported dimensions'
      );
    const bytes = await deps.readFile(outPath);
    if (!bytes.byteLength || bytes.byteLength > 100 * 1024 * 1024)
      throw new Error(
        'Prepared lip-sync video exceeds the provider size limit'
      );
    const key = `director/lipsync-input/${versionId}/kling-v1.mp4`;
    await deps.media.put(key, bytes, 'video/mp4');
    await save({
      status: 'done',
      resourceUrl: `${mediaBase.replace(/\/$/, '')}/${key}`,
      ...output,
    });
    return { outcome: 'done' };
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Lip-sync preparation failed';
    await save({ status: 'failed', error: message.slice(0, 300) });
    return { outcome: 'failed' };
  } finally {
    await deps.removeFile(outPath).catch(() => undefined);
  }
}
