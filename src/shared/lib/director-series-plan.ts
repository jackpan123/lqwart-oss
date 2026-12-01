import {
  ScriptParseOutput,
  type ScriptParseOutput as ParsedScript,
} from '@/shared/contracts/director-script';

/** A validated, small production plan; the full script stays in the document. */
export function directorSeriesPlan(doc: {
  parsedJson: unknown;
  episodeCount: number | null;
  episodeSeconds: number | null;
  outline: string;
  fullText?: string | null;
}) {
  const parsed = ScriptParseOutput.safeParse(doc.parsedJson).data ?? null;
  return {
    episodeCount: doc.episodeCount,
    episodeSeconds: doc.episodeSeconds,
    outline: doc.outline,
    episodes: parsed?.episodes ?? [],
    hasSourceScript: Boolean(doc.fullText?.trim()),
  };
}

export function plannedEpisodeBrief(
  plan: ReturnType<typeof directorSeriesPlan>,
  episodeNo: number
): string {
  const episode = plan.episodes.find((item) => item.index === episodeNo);
  return [
    plan.episodeSeconds
      ? `[Episode length]: ${plan.episodeSeconds} seconds. Use the film's selected aspect ratio.`
      : null,
    episode
      ? `[Episode ${episodeNo}]: ${episode.title}\n${episode.synopsis}\nBeats: ${episode.sceneBeats.join('; ')}`
      : `[Series outline]: ${plan.outline}`,
    plan.hasSourceScript
      ? 'SOURCE SCRIPT: Read the complete original with read_series_script before production. Preserve its dialogue, actions, scene order and ending. Do not add hooks, cliffhangers, characters or plot twists, or pad the story to meet a duration estimate. Only adapt when the user explicitly requests it. Keep the existing cast and voices.'
      : 'Keep the existing cast and voices. Use read_series_script for the complete episode plan. Develop the requested story without imposing an unrequested cliffhanger.',
  ]
    .filter(Boolean)
    .join('\n');
}

/** Normalize model numbering once; persisted plans always address EP1..N. */
export function normalizeScriptEpisodes(parsed: ParsedScript): ParsedScript {
  return {
    ...parsed,
    episodes: parsed.episodes.map((episode, index) => ({
      ...episode,
      index: index + 1,
    })),
  };
}
