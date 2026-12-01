import snapshot from '@/shared/data/director/byteplus-speech-voices.json';
import voices from '@/shared/data/director/public-voices.json';

const tts2 = new Set(snapshot.tts2SpeakerIds);
const tts1 = new Set(snapshot.tts1SpeakerIds);

/** Documentation evidence is not account permission or a successful synthesis. */
export function byteplusSpeakerEvidence(speakerId: string) {
  return tts2.has(speakerId)
    ? 'tts2-listed'
    : tts1.has(speakerId)
      ? 'tts1-only'
      : 'unlisted';
}

/** Offline audit: preserves catalog IDs and speaker IDs, including catalog aliases. */
export function auditByteplusPublicVoices() {
  return voices
    .filter((voice) => voice.model === 'seed-audio-1.0')
    .map((voice) => ({
      catalogId: voice.id,
      name: voice.displayNameI18n.zh,
      speakerId: voice.providerSpeakerId,
      evidence: byteplusSpeakerEvidence(voice.providerSpeakerId),
      accountAccess: 'unverified' as const,
    }));
}
