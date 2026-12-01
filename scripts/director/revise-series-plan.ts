/** Administrative bulk plan import. Uses the same owner-scoped, compare-and-swap
 * business operation as PATCH /api/director/projects/:id/plan. No media jobs. */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import { closeDb } from '../../src/core/db';
import { ScriptParseOutput } from '../../src/shared/contracts/director-script';
import {
  getDirectorSeriesDocForUser,
  reviseDirectorSeriesPlan,
} from '../../src/shared/models/director-series-doc';

async function main() {
  const [userId, projectId, file, seconds, mode] = process.argv.slice(2);
  if (!userId || !projectId || !file || !Number.isInteger(Number(seconds)))
    throw new Error(
      'Usage: revise-series-plan <owner-id> <project-id> <plan.json> <episode-seconds> [--apply]'
    );
  const parsed = ScriptParseOutput.parse(
    JSON.parse(await readFile(file, 'utf8'))
  );
  const before = await getDirectorSeriesDocForUser(userId, projectId);
  if (!before) throw new Error('Owned series document not found');
  const sourceHash = createHash('sha256').update(before.fullText).digest('hex');
  if (mode === '--apply') {
    await reviseDirectorSeriesPlan(userId, projectId, {
      expectedUpdatedAt: before.updatedAt,
      parsed,
      episodeSeconds: Number(seconds),
    });
    const after = await getDirectorSeriesDocForUser(userId, projectId);
    if (
      !after ||
      after.id !== before.id ||
      after.fullText !== before.fullText ||
      after.parsed?.episodes.length !== parsed.episodes.length
    )
      throw new Error('Plan revision verification failed');
    console.log(
      JSON.stringify({
        applied: true,
        projectId,
        documentId: after.id,
        episodes: after.episodeCount,
        sourceSha256: sourceHash,
        updatedAt: after.updatedAt,
      })
    );
  } else
    console.log(
      JSON.stringify({
        applied: false,
        projectId,
        from: before.episodeCount,
        to: parsed.episodes.length,
        sourceSha256: sourceHash,
      })
    );
}
main()
  .catch((error) => {
    console.error(
      error instanceof Error ? error.message : 'Plan revision failed'
    );
    process.exitCode = 1;
  })
  .finally(closeDb);
