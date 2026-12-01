import {
  ELEVEN_LIBRARY_VOICES,
  MINIMAX_LIBRARY_VOICES,
  type LibraryVoice,
} from '@/shared/blocks/audio-suite/voice-data';
import publicVoices from '@/shared/data/director/public-voices.json';
import taxonomy from '@/shared/data/director/voice-taxonomy.json';

export type DirectorCatalogVoice = LibraryVoice & {
  avatarUrl?: string;
  provider: string;
  bindable: boolean;
  voiceTypes: string[];
  dialect?: string;
  languages?: string[];
};
export const DIRECTOR_VOICE_TAXONOMY = taxonomy;
export function directorVoiceCatalog(
  locale: string,
  source: 'public' | 'connected'
): DirectorCatalogVoice[] {
  if (source === 'connected')
    return [
      ...ELEVEN_LIBRARY_VOICES.map((v) => ({ ...v, provider: 'ElevenLabs' })),
      ...MINIMAX_LIBRARY_VOICES.map((v) => ({ ...v, provider: 'MiniMax' })),
    ].map((v) => ({ ...v, bindable: true, voiceTypes: [] }));
  const label = (dimension: string, code: string) => {
    const option = taxonomy
      .find((d) => d.code === dimension)
      ?.options.find((o) => o.code === code);
    const names = option?.nameI18n as Record<string, string> | undefined;
    return names?.[locale] || names?.zh || code;
  };
  return publicVoices.map((v) => {
    const names = v.displayNameI18n as Record<string, string>;
    const language = v.languages[0] || '';
    const tags = [
      ...v.languages.map((l) => label('languages', l)),
      ...(v.accent ? [label('accent', v.accent)] : []),
      label('gender', v.gender),
      label('age_group', v.ageGroup),
    ];
    return {
      id: v.id,
      name: names[locale] || names.zh || v.providerSpeakerId,
      tags,
      meta: tags.join('  '),
      accent: language,
      languages: v.languages,
      dialect: v.accent || undefined,
      gender: v.gender,
      age: v.ageGroup,
      useCases: v.useCases,
      voiceTypes: v.voiceTypes,
      previewUrl: v.previewUrl ?? undefined,
      avatarUrl: v.avatarUrl ?? undefined,
      gradient: 'linear-gradient(135deg,#c6a0fa,#94e2d5)',
      provider: v.model,
      bindable: true,
    };
  });
}

export type VoiceCatalogFilters = Record<string, string[]>;
export function voiceFilterValues(
  voice: DirectorCatalogVoice
): VoiceCatalogFilters {
  return {
    gender: [voice.gender],
    age_group: [voice.age],
    languages: voice.languages ?? [voice.accent],
    accent: voice.dialect ? [voice.dialect] : [],
    emotion_eleven_labs_v4: [],
    voice_styles: voice.voiceTypes,
    use_cases: voice.useCases,
  };
}
export function matchesVoiceFilters(
  voice: DirectorCatalogVoice,
  filters: VoiceCatalogFilters
) {
  const values = voiceFilterValues(voice);
  return Object.entries(filters).every(
    ([key, selected]) =>
      !selected.length || selected.some((code) => values[key]?.includes(code))
  );
}
