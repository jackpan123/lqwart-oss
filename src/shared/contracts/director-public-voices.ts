import voices from '@/shared/data/director/public-voices.json';

/** Stable catalog identity is distinct from the provider's speaker ID. */
const byId = new Map(voices.map((voice) => [voice.id, voice]));
export function publicVoiceById(id: string) {
  return byId.get(id);
}
export function publicVoiceRoute(id: string) {
  const voice = byId.get(id);
  if (!voice) return null;
  return {
    provider:
      voice.model === 'seed-audio-1.0'
        ? ('seed' as const)
        : ('eleven-v4' as const),
    modelSlug:
      voice.model === 'seed-audio-1.0' ? 'seed-audio-1.0' : 'eleven-v4',
    providerVoiceId: voice.providerSpeakerId,
  };
}
