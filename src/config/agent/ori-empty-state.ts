/**
 * Starter chips on Agent Ori's empty state.
 *
 * Starters come in groups of three, one per output type (video, image, audio,
 * in that order), so every screen shows all three. "More ideas" rotates to the
 * next group. A starter may attach reference images that its prompt mentions
 * as `@label`; the bundled starters do not.
 */

/** A reference image attached together with a starter prompt. */
export interface OriStarterReference {
  /** `@label` in the prompt refers to this attachment. */
  label: string;
  mediaType: 'image';
  url: string;
}

/** One starter chip. Selecting it fills the composer without sending. */
export interface OriStarterAction {
  id: string;
  /** Chip icon; each group holds exactly one video, one image and one audio starter. */
  category: 'video' | 'image' | 'audio';
  /** Short chip text (three chips must fit on one row). */
  title: string;
  /** Prompt placed in the composer. */
  prompt: string;
  /** Reference images attached with the prompt (may be empty). */
  references: OriStarterReference[];
}

/** One group = the three chips shown at a time. */
export interface OriStarterGroup {
  id: string;
  actions: OriStarterAction[];
}

export const ORI_STARTER_GROUPS: OriStarterGroup[] = [
  {
    id: 'everyday',
    actions: [
      {
        id: 'everyday-pet-adventure',
        category: 'video',
        title: 'Animate a pet adventure',
        prompt:
          'Make a 10-second video of a corgi in a tiny explorer hat crossing a rope bridge in the jungle, playful and bright.',
        references: [],
      },
      {
        id: 'everyday-birthday-card',
        category: 'image',
        title: 'Design a birthday card',
        prompt:
          'Design a birthday card with hand-painted wildflowers and the words "Happy Birthday, Grandma" in elegant lettering.',
        references: [],
      },
      {
        id: 'everyday-morning-music',
        category: 'audio',
        title: 'Compose morning music',
        prompt:
          'Compose a gentle acoustic guitar piece, about 60 seconds, for a slow Sunday morning.',
        references: [],
      },
    ],
  },
  {
    id: 'products',
    actions: [
      {
        id: 'products-turntable',
        category: 'video',
        title: 'Show a product on a turntable',
        prompt:
          'Make a clean product video of a pair of wireless earbuds rotating slowly on a white turntable, soft studio light.',
        references: [],
      },
      {
        id: 'products-hero-still',
        category: 'image',
        title: 'Create a hero product shot',
        prompt:
          'Create a hero shot of a glass perfume bottle on wet black stone with soft reflections and a single rim light.',
        references: [],
      },
      {
        id: 'products-ad-jingle',
        category: 'audio',
        title: 'Write an ad jingle',
        prompt:
          'Write a cheerful 15-second jingle for a lemonade brand, with whistling and ukulele.',
        references: [],
      },
    ],
  },
  {
    id: 'stories',
    actions: [
      {
        id: 'stories-opening-scene',
        category: 'video',
        title: 'Shoot an opening scene',
        prompt:
          'Make the opening shot of a mystery film: a lighthouse keeper climbs the stairs at dusk as a storm rolls in.',
        references: [],
      },
      {
        id: 'stories-movie-poster',
        category: 'image',
        title: 'Design a movie poster',
        prompt:
          'Design a poster for a sci-fi film called "Low Orbit": a lone astronaut silhouetted against Earth, bold title type.',
        references: [],
      },
      {
        id: 'stories-tense-score',
        category: 'audio',
        title: 'Score a tense moment',
        prompt:
          'Compose 30 seconds of tense, low string music for a chase scene, building to a sudden stop.',
        references: [],
      },
    ],
  },
  {
    id: 'social',
    actions: [
      {
        id: 'social-recipe-reel',
        category: 'video',
        title: 'Make a recipe reel',
        prompt:
          'Make a vertical video showing quick overhead shots of pancakes being made, upbeat and colourful.',
        references: [],
      },
      {
        id: 'social-avatar',
        category: 'image',
        title: 'Draw a profile avatar',
        prompt:
          'Draw a friendly cartoon avatar of a girl with curly red hair and round glasses, flat colours, circle crop.',
        references: [],
      },
      {
        id: 'social-background-loop',
        category: 'audio',
        title: 'Make a background loop',
        prompt:
          'Make a 20-second lo-fi beat that loops cleanly, for a study vlog.',
        references: [],
      },
    ],
  },
];

export function oriStarterById(id: string): OriStarterAction | null {
  for (const group of ORI_STARTER_GROUPS) {
    const hit = group.actions.find((action) => action.id === id);
    if (hit) return hit;
  }
  return null;
}
