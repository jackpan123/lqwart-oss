/**
 * Built-in voice library for the voice-over, voice-changer and Director voice pickers.
 *
 * Each entry's `id` is the provider's own voice identifier and is sent to the
 * endpoint unchanged:
 *   - ElevenLabs: voice IDs of the default voices listed in the ElevenLabs docs
 *     (accepted as `voice` by the fal ElevenLabs endpoints);
 *   - MiniMax: system voice IDs from the MiniMax speech documentation
 *     (`voice_setting.voice_id`).
 *
 * Labels, tags and grouping are our own. The list is intentionally short; a
 * deployment can extend it freely. No audio previews are bundled, so
 * `previewUrl` is optional and the pickers hide the play control when it is
 * missing.
 */

export type LibraryVoice = {
  /** Provider voice identifier (ElevenLabs voice_id / MiniMax voice id). */
  id: string;
  name: string;
  /** Chips shown on the row: accent, age, gender, primary use. */
  tags: string[];
  /** Secondary line under the name, joined with ` · `. */
  meta: string;
  /** Normalised filter values (lower case; empty string = not set). */
  accent: string;
  gender: string;
  age: string;
  useCases: string[];
  /** Optional preview clip; not bundled with the open-source build. */
  previewUrl?: string;
  /** CSS background used for the round avatar. */
  gradient: string;
};

/** Our own avatar palette; one entry is picked per voice from a hash of its id. */
const AVATAR_GRADIENTS = [
  'linear-gradient(135deg, #6ee7b7 0%, #3b82f6 100%)',
  'linear-gradient(135deg, #fcd34d 0%, #f97316 100%)',
  'linear-gradient(135deg, #f9a8d4 0%, #8b5cf6 100%)',
  'linear-gradient(135deg, #93c5fd 0%, #22d3ee 100%)',
  'linear-gradient(135deg, #fca5a5 0%, #e11d48 100%)',
  'linear-gradient(135deg, #a7f3d0 0%, #10b981 100%)',
  'linear-gradient(135deg, #c4b5fd 0%, #6366f1 100%)',
  'linear-gradient(135deg, #fde68a 0%, #84cc16 100%)',
] as const;

/** FNV-1a over the id, so the same voice always gets the same colour. */
export function voiceAvatarGradient(id: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    hash ^= id.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return AVATAR_GRADIENTS[hash % AVATAR_GRADIENTS.length];
}

const title = (value: string) =>
  value
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');

function voice(
  id: string,
  name: string,
  accent: string,
  gender: 'female' | 'male',
  age: string,
  useCases: string[]
): LibraryVoice {
  return {
    id,
    name,
    tags: [title(accent), title(age), title(gender), title(useCases[0] ?? '')].filter(Boolean),
    meta: [useCases[0], gender, accent, age].filter(Boolean).join(' · '),
    accent,
    gender,
    age,
    useCases,
    gradient: voiceAvatarGradient(id),
  };
}

export const ELEVEN_LIBRARY_VOICES: readonly LibraryVoice[] = [
  voice('EXAVITQu4vr4xnSDxMaL', 'Sarah', 'american', 'female', 'young', ['narration', 'social_media']),
  voice('pNInz6obpgDQGcFmaJgB', 'Adam', 'american', 'male', 'middle_aged', ['narration', 'advertisement']),
  voice('nPczCjzI2devNBz1zQrb', 'Brian', 'american', 'male', 'middle_aged', ['narration']),
  voice('JBFqnCBsd6RMkjVDRZzb', 'George', 'british', 'male', 'middle_aged', ['narration', 'characters_animation']),
  voice('pFZP5JQG7iQjIQuC4Bku', 'Lily', 'british', 'female', 'middle_aged', ['narration', 'news']),
];

export const MINIMAX_LIBRARY_VOICES: readonly LibraryVoice[] = [
  voice('English_expressive_narrator', 'Expressive Narrator', 'english', 'male', 'adult', ['narration', 'storytelling']),
  voice('English_Graceful_Lady', 'Graceful Lady', 'english', 'female', 'adult', ['narration']),
  voice('English_Trustworth_Man', 'Trustworthy Man', 'english', 'male', 'adult', ['advertisement']),
  voice('English_CalmWoman', 'Calm Woman', 'english', 'female', 'adult', ['meditation']),
  voice('English_Diligent_Man', 'Diligent Man', 'english', 'male', 'young_adult', ['podcast']),
  voice('Chinese (Mandarin)_News_Anchor', 'News Anchor (Mandarin)', 'chinese', 'female', 'adult', ['news']),
  voice('Chinese (Mandarin)_Reliable_Executive', 'Executive (Mandarin)', 'chinese', 'male', 'adult', ['narration']),
  voice('Chinese (Mandarin)_Warm_Girl', 'Warm Girl (Mandarin)', 'chinese', 'female', 'young_adult', ['characters_animation']),
  voice('Chinese (Mandarin)_Gentle_Youth', 'Gentle Youth (Mandarin)', 'chinese', 'male', 'young_adult', ['storytelling']),
  voice('Chinese (Mandarin)_Radio_Host', 'Radio Host (Mandarin)', 'chinese', 'male', 'adult', ['podcast']),
];

export const DEFAULT_ELEVEN_VOICE = ELEVEN_LIBRARY_VOICES[0];
export const DEFAULT_MINIMAX_VOICE = MINIMAX_LIBRARY_VOICES[0];

const ALL_BY_ID = new Map(
  [...ELEVEN_LIBRARY_VOICES, ...MINIMAX_LIBRARY_VOICES].map((v) => [v.id, v])
);

/** Look a voice up by id; unknown ids (e.g. from a URL) return null. */
export function libraryVoiceById(
  id: string | null | undefined
): LibraryVoice | null {
  return (id ? ALL_BY_ID.get(id) : undefined) ?? null;
}

/** Sorted distinct values of one filter dimension, for the filter menus. */
export function distinctValues(
  voices: readonly LibraryVoice[],
  key: 'accent' | 'gender' | 'age' | 'useCases'
): string[] {
  const values = new Set<string>();
  for (const v of voices) {
    const raw = key === 'useCases' ? v.useCases : [v[key]];
    for (const value of raw) if (value) values.add(value);
  }
  return [...values].sort((a, b) => a.localeCompare(b));
}
