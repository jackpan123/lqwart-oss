/** One owner-authorized episode document, dispatched to the durable server runner. */
import { readFile } from 'node:fs/promises';

import { closeDb } from '../../src/core/db';
import { EpisodePreparationInput } from '../../src/shared/contracts/director-episode-preparation';
import { prepareDirectorEpisode } from '../../src/shared/models/director-episode-preparation';

async function main() {
  const [userId, storyId, file, mode] = process.argv.slice(2);
  if (!userId || !storyId || !file)
    throw new Error(
      'Usage: prepare-episode <owner-id> <story-id> <episode.json> [--apply]'
    );
  const manifest = EpisodePreparationInput.parse(
    JSON.parse(await readFile(file, 'utf8'))
  );
  if (mode !== '--apply') {
    console.log(
      JSON.stringify({
        applied: false,
        shots: manifest.shots.length,
        dialogue: manifest.dialogue.length,
        credits: manifest.production.budgetLimit,
        reviewUsd: manifest.production.autoReview.budgetUsd,
      })
    );
    return;
  }
  const row = await prepareDirectorEpisode(userId, storyId, manifest);
  console.log(
    JSON.stringify({
      applied: true,
      id: row.id,
      state: row.state,
      runId: row.runId,
      error: row.error,
    })
  );
}
main()
  .catch((error) => {
    console.error(
      error instanceof Error ? error.message : 'Episode preparation failed'
    );
    process.exitCode = 1;
  })
  .finally(closeDb);
