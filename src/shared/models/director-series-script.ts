/** Bounded script reads shared by episode planning and source pagination. */
export const SERIES_SCRIPT_SLICE_CHARS = 4000;

type ScriptDoc = {
  parsedJson: unknown;
  fullText: string | null;
  outline: string | null;
  episodeCount: number | null;
  episodeSeconds: number | null;
};

export function readDirectorSeriesScript(
  doc: ScriptDoc,
  input: { episode?: number; offset?: number }
) {
  let parsed = doc.parsedJson;
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      parsed = null;
    }
  }
  const episodes =
    parsed &&
    typeof parsed === 'object' &&
    !Array.isArray(parsed) &&
    Array.isArray((parsed as { episodes?: unknown }).episodes)
      ? (parsed as { episodes: Record<string, unknown>[] }).episodes
      : null;
  const fullText = doc.fullText ?? '';
  const start = Math.min(Math.max(0, input.offset ?? 0), fullText.length);
  const text = fullText.slice(start, start + SERIES_SCRIPT_SLICE_CHARS);
  const sourcePage = {
    sourceScope: 'full_series' as const,
    outline: doc.outline,
    text,
    offset: start,
    totalLength: fullText.length,
    nextOffset:
      start + text.length < fullText.length ? start + text.length : null,
  };
  const common = {
    ok: true as const,
    available: true as const,
    episodeCount: doc.episodeCount,
    episodeSeconds: doc.episodeSeconds,
  };
  if (input.episode !== undefined && episodes) {
    const episode = input.episode;
    const entry =
      episodes.find(
        (item) =>
          item && (item.index ?? item.episode ?? item.episodeNo) === episode
      ) ?? episodes[episode - 1];
    if (!entry || typeof entry !== 'object') {
      return {
        ok: false as const,
        error: 'not_found',
        message: `the script has ${episodes.length} episode entries, none numbered ${episode}`,
      };
    }
    return {
      ...common,
      episode,
      title: typeof entry.title === 'string' ? entry.title : null,
      synopsis: typeof entry.synopsis === 'string' ? entry.synopsis : null,
      sceneBeats: Array.isArray(entry.sceneBeats)
        ? entry.sceneBeats.filter(
            (beat): beat is string => typeof beat === 'string'
          )
        : [],
      sourceTextLength: fullText.length,
      sourceRead: fullText.length > 0 ? { episode, offset: 0 } : null,
      note: 'Scene beats are the reviewed episode plan, not the full screenplay. Read source pages for the original dialogue and actions before production. Source pages cover the full series; do not treat another episode as this episode.',
      ...(input.offset !== undefined ? sourcePage : {}),
    };
  }
  return { ...common, ...sourcePage };
}
