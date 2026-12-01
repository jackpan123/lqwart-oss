/** Offline only: pnpm exec tsx scripts/registry/audit-byteplus-voices.ts [--rows]
 * Does not load credentials or invoke any provider endpoint.
 */
import { auditByteplusPublicVoices } from '../../src/shared/contracts/byteplus-speech-voices';
import snapshot from '../../src/shared/data/director/byteplus-speech-voices.json';

const rows = auditByteplusPublicVoices();
const count = (values: typeof rows) =>
  Object.fromEntries(
    ['tts2-listed', 'tts1-only', 'unlisted'].map((status) => [
      status,
      values.filter((v) => v.evidence === status).length,
    ])
  );
const unique = [...new Map(rows.map((row) => [row.speakerId, row])).values()];
console.log(
  JSON.stringify(
    {
      checkedAt: snapshot.checkedAt,
      sources: [snapshot.tts2Source, snapshot.tts1Source],
      catalogRecords: rows.length,
      uniqueSpeakerIds: unique.length,
      recordEvidence: count(rows),
      uniqueSpeakerEvidence: count(unique),
      accountAccess: 'unverified',
      note: 'A listing is not account access. Unlisted does not mean invalid. No synthesis was performed.',
      ...(process.argv.includes('--rows') ? { rows } : {}),
    },
    null,
    2
  )
);
