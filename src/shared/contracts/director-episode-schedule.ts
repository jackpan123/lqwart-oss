/** Generated footage is a source allowance; editing follows full measured speech. */
export function scheduleEpisodeShots(
  shots: Array<{
    shotId: string;
    sourceDurationMs: number;
    editDurationMs: number;
  }>,
  audio: Array<{ shotId: string; offsetMs: number; durationMs: number }>
) {
  if (new Set(shots.map((shot) => shot.shotId)).size !== shots.length)
    throw new Error('Each shot must have one place in the episode.');
  let cursor = 0;
  return shots.map((shot) => {
    const lines = audio.filter((line) => line.shotId === shot.shotId);
    const speechEnd = Math.max(
      0,
      ...lines.map((line) => line.offsetMs + line.durationMs)
    );
    // Keep a short natural release after speech when the source has room.
    const duration = Math.max(
      shot.editDurationMs,
      Math.min(shot.sourceDurationMs, speechEnd + (lines.length ? 250 : 0))
    );
    if (
      !Number.isFinite(duration) ||
      duration < 500 ||
      duration > shot.sourceDurationMs ||
      speechEnd > shot.sourceDurationMs
    )
      throw new Error(
        `Shot ${shot.shotId} needs longer source footage to preserve its complete dialogue.`
      );
    const window = {
      shotId: shot.shotId,
      startMs: cursor,
      endMs: cursor + Math.ceil(duration),
    };
    cursor = window.endMs;
    return window;
  });
}
