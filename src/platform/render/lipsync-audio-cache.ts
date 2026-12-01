/** Shared keyed preparation receipts. Legacy single-slot receipts remain readable
 * during rolling deployment, but every new write preserves other dialogue keys. */
import { sql, type SQL, type SQLWrapper } from 'drizzle-orm';

export const LIPSYNC_AUDIO_STALE_MS = 300_000;
const objectOf = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

export function readLipSyncAudioRequest(metadata: unknown, requestKey: string) {
  const meta = objectOf(metadata);
  const keyed = objectOf(meta.lipsyncAudioRequests)[requestKey];
  if (keyed !== undefined) return objectOf(keyed);
  const legacy = objectOf(meta.lipsyncAudio);
  return legacy.requestKey === requestKey ? legacy : {};
}

export function lipSyncAudioRequestSql(
  metadata: SQLWrapper,
  requestKey: string
): SQL {
  return sql`coalesce(
    ${metadata}->'lipsyncAudioRequests'->${requestKey},
    CASE WHEN ${metadata}->'lipsyncAudio'->>'requestKey' = ${requestKey}
      THEN ${metadata}->'lipsyncAudio' END
  )`;
}

export function setLipSyncAudioRequestSql(
  metadata: SQLWrapper,
  requestKey: string,
  value: SQL
): SQL {
  return sql`jsonb_set(coalesce(${metadata}, '{}'::jsonb), '{lipsyncAudioRequests}',
    (CASE WHEN jsonb_typeof(${metadata}->'lipsyncAudioRequests') = 'object'
      THEN ${metadata}->'lipsyncAudioRequests' ELSE '{}'::jsonb END)
    || jsonb_build_object(${requestKey}::text, ${value}))`;
}
