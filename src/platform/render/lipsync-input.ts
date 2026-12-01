/** Kling's published input envelope, checked again by ffprobe before submission.
 * https://fal.ai/models/fal-ai/kling-video/lipsync/audio-to-video/api (2026-10-13)
 * Preparation preserves the source duration and framing; it is not AI generation.
 */
export const KLING_LIPSYNC_MIN_EDGE = 720;
export const KLING_LIPSYNC_MAX_EDGE = 1920;

export function isKlingLipSyncSize(width: unknown, height: unknown): boolean {
  return [width, height].every(
    (edge) =>
      typeof edge === 'number' &&
      Number.isFinite(edge) &&
      edge >= KLING_LIPSYNC_MIN_EDGE &&
      edge <= KLING_LIPSYNC_MAX_EDGE
  );
}

export function klingLipSyncSize(width: number, height: number) {
  if (![width, height].every((edge) => Number.isFinite(edge) && edge > 0))
    throw new Error('Source video dimensions are unknown');
  const even = (edge: number) =>
    Math.max(720, Math.min(1920, Math.ceil(edge / 2) * 2));
  const min = Math.min(width, height);
  const max = Math.max(width, height);
  /*
   * Preserve native dimensions when the source already fits Kling's
   * [720, 1920] edge envelope. The old code always scaled the short edge to
   * exactly 720, so a native 768P MiniMax-H3 shot was silently reduced to
   * 1280×720 and then upscaled by a 768p export. 768 is a legal edge.
   */
  if (min >= KLING_LIPSYNC_MIN_EDGE && max <= KLING_LIPSYNC_MAX_EDGE)
    return { width: even(width), height: even(height) };
  const scale =
    min < KLING_LIPSYNC_MIN_EDGE
      ? KLING_LIPSYNC_MIN_EDGE / min
      : KLING_LIPSYNC_MAX_EDGE / max;
  return { width: even(width * scale), height: even(height * scale) };
}

export function trustedLipSyncSource(
  source: string,
  mediaBase: string
): boolean {
  try {
    const url = new URL(source);
    const base = new URL(mediaBase);
    return (
      url.protocol === 'https:' &&
      url.origin === base.origin &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      url.pathname.startsWith(`${base.pathname.replace(/\/$/, '')}/`) &&
      /\.(mp4|mov)$/i.test(url.pathname)
    );
  } catch {
    return false;
  }
}

/** Preserve speech timing and cover the whole source shot, including silent
 * reactions after the line. The model's minimum alone leaves the tail without
 * an audio reference. Only silence is added; never slow down or repeat speech. */
export function lipSyncAudioPlan(params: {
  audioSeconds: number;
  videoSeconds: number;
  minimumSeconds: number;
  offsetMs: number;
}) {
  const { audioSeconds, videoSeconds, minimumSeconds, offsetMs } = params;
  if (
    ![audioSeconds, videoSeconds, minimumSeconds].every(
      (n) => Number.isFinite(n) && n > 0
    ) ||
    !Number.isInteger(offsetMs) ||
    offsetMs < 0 ||
    offsetMs > 60_000
  )
    throw new Error('Lip-sync timing is invalid');
  const durationMs = Math.max(
    Math.ceil(videoSeconds * 1000),
    Math.ceil(minimumSeconds * 1000),
    offsetMs + Math.ceil(audioSeconds * 1000)
  );
  if (durationMs > Math.round(videoSeconds * 1000) + 50)
    throw new Error(
      'The dialogue and its start offset run past the source shot. Trim the dialogue or split the shot first.'
    );
  return {
    offsetMs,
    durationMs,
    needed: offsetMs > 0 || Math.ceil(audioSeconds * 1000) < durationMs,
  };
}
