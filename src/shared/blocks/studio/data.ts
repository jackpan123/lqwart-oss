import { Globe, UserRound } from 'lucide-react';

import type { StudioConfig } from './types';

export const STUDIOS: Record<'world' | 'character', StudioConfig> = {
  world: {
    key: 'world',
    label: 'World',
    icon: Globe,
    tagline: 'Build immersive worlds from a single idea or image.',
    quickStarts: [
      { key: 'create-world', title: 'Create World', seed: 'lq-ws-create' },
      { key: 'world-cam', title: '3D World Cam', seed: 'lq-ws-cam' },
      { key: 'cast-in-scene', title: 'Cast in Scene', seed: 'lq-ws-cast' },
    ],
    samples: [
      { seed: 'lq-wsm-lagoon', name: 'Lantern Lagoon at Dusk' },
      { seed: 'lq-wsm-terrace', name: 'Marble Terrace Gardens' },
      { seed: 'lq-wsm-arcade', name: 'Neon Rain Arcade Alley' },
      { seed: 'lq-wsm-orchard', name: 'Cloudtop Orchard Village' },
      { seed: 'lq-wsm-harbor', name: 'Fog Harbor Lighthouse' },
      { seed: 'lq-wsm-library', name: 'Spiral Library of Echoes' },
      { seed: 'lq-wsm-dunes', name: 'Glass Dunes at Midnight' },
      { seed: 'lq-wsm-springs', name: 'Emerald Hot Springs' },
    ],
    nameStyle: 'below',
  },
  character: {
    key: 'character',
    label: 'Character',
    icon: UserRound,
    tagline: 'Design original characters from any idea or image.',
    quickStarts: [
      {
        key: 'create-character',
        title: 'Create Character',
        seed: 'lq-cs-create',
        badge: 'new',
      },
      { key: 'character-image', title: 'Character Image', seed: 'lq-cs-image' },
      { key: 'character-video', title: 'Character Video', seed: 'lq-cs-video' },
      {
        key: 'talking-video',
        title: 'Talking Video',
        seed: 'lq-cs-talking',
        pinned: true,
      },
      {
        key: 'motion-sync',
        title: 'Motion Sync',
        seed: 'lq-cs-motion',
        pinned: true,
      },
    ],
    samples: [
      { seed: 'lq-csm-aria', name: 'Aria' },
      { seed: 'lq-csm-bruno', name: 'Bruno' },
      { seed: 'lq-csm-celia', name: 'Celia' },
      { seed: 'lq-csm-dorian', name: 'Dorian' },
      { seed: 'lq-csm-esme', name: 'Esme' },
      { seed: 'lq-csm-felix', name: 'Felix' },
      { seed: 'lq-csm-greta', name: 'Greta' },
      { seed: 'lq-csm-hugo', name: 'Hugo' },
    ],
    nameStyle: 'inside',
  },
};

export const studioImage = (seed: string, width = 480, height = 640) =>
  `https://picsum.photos/seed/${seed}/${width}/${height}`;
