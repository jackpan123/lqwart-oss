import {
  ProviderError,
  type AsyncDispatchRequest,
} from '@/platform/kernel/provider';

import { byteplusSpeakerEvidence } from '@/shared/contracts/byteplus-speech-voices';

export const SEED_AUDIO_ENDPOINT =
  'https://voice.ap-southeast-1.bytepluses.com/api/v3/tts/create';

const invalid = (message: string): never => {
  throw new ProviderError('invalid', `byteplus-speech: ${message}`);
};

function parameter(value: unknown, fallback: number, min: number, max: number) {
  if (value === undefined) return fallback;
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    value < min ||
    value > max
  )
    return invalid(`parameter must be a finite number in [${min}, ${max}]`);
  return value;
}

/** Pure request preparation: no network, credentials, quote or generation side effects.
 * Only a single preset speaker is supported initially. No implicit voice, cloning,
 * audio/image conditioning, prompt rewriting, or voice-family fallback.
 * Official API reference checked 2026-10-26 (updated 2026-10-12).
 */
export function prepareSeedAudioRequest(request: AsyncDispatchRequest) {
  if (request.providerModelId !== 'seed-audio-1.0')
    invalid('unsupported model');
  if (request.mediaType && request.mediaType !== 'audio') invalid('audio only');
  if (
    typeof request.prompt !== 'string' ||
    !request.prompt.trim() ||
    request.prompt.length > 3000
  )
    invalid('text must contain 1–3000 characters');
  if (request.n !== undefined && request.n !== 1)
    invalid('one output per request');
  if (
    request.imageUrl ||
    request.imageUrls?.length ||
    request.audioUrl ||
    request.videoUrl ||
    request.endImageUrl
  )
    invalid('only a preset speaker reference is supported');
  // The API has no hard duration cap below 120s; never pretend this is enforced.
  if (request.durationSeconds !== undefined)
    invalid('duration limit is not supported');
  const tp = request.toolParams ?? {};
  const supported = new Set(['voice', 'speed', 'volume', 'pitch']);
  for (const key of Object.keys(tp)) {
    if (tp[key] !== undefined && !supported.has(key))
      invalid(`unsupported parameter: ${key}`);
  }
  const speaker = tp.voice;
  if (typeof speaker !== 'string' || !speaker)
    invalid('exact speaker ID is required');
  if (byteplusSpeakerEvidence(speaker as string) !== 'tts2-listed')
    invalid(
      'speaker compatibility is unverified; no replacement voice will be used'
    );
  const speed = parameter(tp.speed, 1, 0.5, 2);
  const volume = parameter(tp.volume, 1, 0.5, 2);
  const pitch = parameter(tp.pitch, 0, -12, 12);
  if (!Number.isInteger(pitch)) invalid('pitch must be an integer');
  return {
    model: 'seed-audio-1.0' as const,
    text_prompt: request.prompt,
    references: [{ speaker: speaker as string }],
    audio_config: {
      format: 'mp3' as const,
      sample_rate: 44100,
      speech_rate: Math.round((speed - 1) * 100),
      loudness_rate: Math.round((volume - 1) * 100),
      pitch_rate: pitch,
      enable_subtitle: false,
    },
  };
}
