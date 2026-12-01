/**
 * Preset galleries for Replace Background, Relight Video and Restyle Video.
 *
 * Selecting a preset sets the prompt (and, when the preset has an image, the
 * reference image sent to the endpoint). The open-source build ships prompt-only
 * presets: `imageKey` is optional, cards without one show a gradient swatch, and
 * a deployment can add its own preset images under the same keys.
 */
import type { VideoCardGalleryItem } from './types';

const preset = (id: string, label: string, prompt: string): VideoCardGalleryItem => ({
  id,
  label,
  prompt,
});

/** Replace Background presets. The first one is the form's default prompt. */
export const VIDEO_BG_PRESETS: VideoCardGalleryItem[] = [
  preset('bg-plain-studio', 'Plain Studio', 'Place the subject in front of a seamless light-grey studio backdrop with soft, even key light.'),
  preset('bg-home-office', 'Home Office', 'Place the subject in a tidy home office with a bookshelf, a desk lamp and daylight from a side window.'),
  preset('bg-city-rooftop', 'City Rooftop', 'Place the subject on a city rooftop at dusk, with distant skyscraper lights and a soft blue sky.'),
  preset('bg-beach-sunset', 'Beach at Sunset', 'Place the subject on a quiet beach at sunset, with gentle waves and warm orange light.'),
  preset('bg-forest-trail', 'Forest Trail', 'Place the subject on a forest trail with tall pine trees and dappled morning sunlight.'),
  preset('bg-cafe-corner', 'Cafe Corner', 'Place the subject in the corner of a small cafe with wooden tables, plants and warm pendant lights.'),
  preset('bg-night-market', 'Night Market', 'Place the subject in a busy night market with paper lanterns, food stalls and colourful signs.'),
  preset('bg-mountain-lake', 'Mountain Lake', 'Place the subject beside a calm mountain lake with snowy peaks reflected in the water.'),
];

/** Relight Video presets, grouped by the kind of change. */
export const VIDEO_LIGHT_GROUPS: {
  label: string;
  items: VideoCardGalleryItem[];
}[] = [
  {
    label: 'Light source',
    items: [
      preset('li-morning-sun', 'Morning Sun', 'Relight the scene with low, warm morning sunlight coming from one side and long soft shadows.'),
      preset('li-studio-softbox', 'Studio Softbox', 'Relight the scene with a large frontal softbox: bright, even and low in contrast.'),
      preset('li-window-side', 'Window Side Light', 'Relight the scene with daylight from a single window, falling off gently into shadow.'),
      preset('li-neon-edges', 'Neon Edges', 'Relight the scene with cyan and pink neon light along the edges of the subject against a dark surrounding.'),
      preset('li-overhead-noon', 'Overhead Noon', 'Relight the scene with strong overhead midday sun and crisp, short shadows.'),
    ],
  },
  {
    label: 'Mood',
    items: [
      preset('mo-warm-evening', 'Warm Evening', 'Give the scene a warm evening mood with amber lamps and soft, cosy shadows.'),
      preset('mo-cold-blue', 'Cold Blue Night', 'Give the scene a cold night mood with blue moonlight and deep shadows.'),
      preset('mo-faded-film', 'Faded Film', 'Give the scene a faded film look with lifted blacks, warm tint and light grain.'),
      preset('mo-high-key', 'Bright and Airy', 'Give the scene a bright, airy mood with soft pastel tones and very little shadow.'),
      preset('mo-noir', 'Film Noir', 'Give the scene a film-noir mood with hard contrast and a single hard light.'),
    ],
  },
  {
    label: 'Atmosphere',
    items: [
      preset('at-morning-mist', 'Morning Mist', 'Add a light morning mist that softens the background and diffuses the light.'),
      preset('at-falling-rain', 'Falling Rain', 'Add falling rain with wet, reflective surfaces and cool light.'),
      preset('at-snowfall', 'Snowfall', 'Add gently falling snow with cool, quiet winter light.'),
      preset('at-stage-haze', 'Stage Haze', 'Add stage haze so beams of light become visible behind the subject.'),
      preset('at-dust-motes', 'Dust in Sunlight', 'Add fine dust floating in shafts of warm sunlight.'),
    ],
  },
];

/** Restyle Video styles. The style is the whole prompt on this tool. */
export const VIDEO_RESTYLE_GROUPS: {
  label: string;
  items: VideoCardGalleryItem[];
}[] = [
  {
    label: 'Illustration',
    items: [
      preset('style-watercolor', 'Watercolor', 'Restyle the video as a loose watercolor painting with soft edges and paper texture.'),
      preset('style-ink', 'Ink Drawing', 'Restyle the video as a black ink drawing with expressive line work.'),
      preset('style-comic', 'Comic Book', 'Restyle the video as a colour comic book with bold outlines and halftone shading.'),
      preset('style-anime', 'Anime', 'Restyle the video as a hand-drawn anime with clean lines and cel shading.'),
    ],
  },
  {
    label: '3D',
    items: [
      preset('style-clay', 'Clay Animation', 'Restyle the video as stop-motion clay animation with visible fingerprints in the clay.'),
      preset('style-toy-bricks', 'Toy Bricks', 'Restyle the video as if everything were built from plastic toy bricks.'),
      preset('style-low-poly', 'Low Poly', 'Restyle the video as a low-poly 3D render with flat-shaded facets.'),
    ],
  },
  {
    label: 'Photographic',
    items: [
      preset('style-black-white', 'Black and White', 'Restyle the video as high-contrast black-and-white film.'),
      preset('style-retro-vhs', 'Retro VHS', 'Restyle the video as a worn VHS recording with colour bleed and scan lines.'),
      preset('style-infrared', 'Infrared', 'Restyle the video as infrared photography with white foliage and dark skies.'),
    ],
  },
];
