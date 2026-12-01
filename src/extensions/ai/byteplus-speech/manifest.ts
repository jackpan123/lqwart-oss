import type { ProviderManifest } from '@/platform/kernel/provider-manifest';

/** Seed Speech uses a separate X-Api-Key; never reuse ModelArk or VOD credentials. */
export const byteplusSpeechManifest: ProviderManifest = {
  slug: 'byteplus-speech',
  label: 'BytePlus Seed Speech',
  homepage: 'https://www.byteplus.com',
  docsUrl: 'https://docs.byteplus.com/en/docs/byteplusvoice/seedaudio-01',
  mediaTypes: ['audio'],
  lanes: ['async'],
  credentials: [
    {
      env: 'BYTEPLUS_SEED_SPEECH_API_KEY',
      required: true,
      label: 'Seed Speech API Key (X-Api-Key, Singapore)',
    },
  ],
};
