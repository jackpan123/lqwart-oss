import { describe, expect, it } from 'vitest';

import {
  CREATE_MODEL_PRESENTATION,
} from '@/shared/blocks/image-suite/model-decor';
import { RECOMMENDED_MEDIA } from '@/shared/blocks/image-suite/recommended-media';

const EXPECTED = [
  [
    'gpt-image-2',
    'GPT Image 2',
    "OpenAI's next-gen image model",
    'New',
    'Reference',
    'OpenAI',
  ],
  [
    'gemini-3.1-flash-lite-image',
    'Nano Banana 2 Lite',
    "Google's high-efficiency image model",
    'New',
    'Reference',
    'Google',
  ],
  [
    'gemini-3.1-flash-image',
    'Nano Banana 2',
    "Google's Gemini 3.1 Flash image model",
    'New',
    'Reference,4K',
    'Google',
  ],
  [
    'seedream-5.0-pro',
    'Seedream 5.0 Pro',
    "Bytedance's flagship 5.0 image model",
    'New',
    'Reference,2K',
    'Seedream',
  ],
  [
    'gemini-3-pro-image',
    'Nano Banana Pro',
    "Google's premium image model",
    '',
    'Reference,4K',
    'Google',
  ],
  [
    'recraft-v4',
    'Recraft V4',
    "Recraft's image & SVG generation model",
    'New',
    '2K,SVG',
    'Recraft',
  ],
  [
    'wan-2.7-image',
    'Wan 2.7',
    "Alibaba's image model with facial control & text rendering",
    'New',
    'Reference,4K',
    'Wan',
  ],
  [
    'grok-imagine-image-2',
    'Grok Imagine Image 2.0',
    "xAI's 2.0 image model — sharper text, precision editing",
    '',
    'Reference,2K',
    'xAI',
  ],
  [
    'grok-imagine',
    'Grok Imagine',
    "xAI's Aurora-powered image model",
    'New,Fast',
    'Reference,2K',
    'xAI',
  ],
  [
    'seedream-5.0-lite',
    'Seedream 5.0 Lite',
    "Bytedance's lightweight 5.0 image model (2K/3K)",
    '',
    'Reference,3K',
    'Seedream',
  ],
  [
    'seedream-4.5',
    'Seedream 4.5',
    "Bytedance's advanced image model",
    'Fast',
    'Reference,4K',
    'Seedream',
  ],
  [
    'kling-3-omni',
    'Kling 3.0 Omni',
    "Kling's advanced image model",
    '',
    'Reference,4K',
    'Kling',
  ],
  [
    'gemini-2.5-flash-image',
    'Nano Banana',
    "Google's standard image model",
    '',
    'Reference',
    'Google',
  ],
  [
    'seedream-4.0',
    'Seedream 4.0',
    "Bytedance's standard image model",
    '',
    'Reference,4K',
    'Seedream',
  ],
  [
    'qwen-image-3',
    'Qwen Image 3.0',
    'Alibaba image generation with Standard and Pro modes',
    'New',
    'Reference',
    'Qwen',
  ],
  [
    'qwen-image-2',
    'Qwen Image 2',
    'Enhanced realism and improved text rendering',
    'Fast',
    'Open-source',
    'Qwen',
  ],
  [
    'kling-o1',
    'Kling O1',
    'Multi-reference & visual input remix',
    '',
    'Reference,2K',
    'Kling',
  ],
  [
    'flux-kontext-pro',
    'Flux Kontext Pro',
    'Enhanced context consistency',
    '',
    'Reference',
    'Flux',
  ],
  [
    'gpt-image-1.5',
    'GPT Image 1.5',
    "OpenAI's flagship image model",
    '',
    'Reference',
    'OpenAI',
  ],
  [
    'flux-2-pro',
    'Flux 2 Pro',
    'Enhanced speed & multi-reference',
    '',
    'Reference',
    'Flux',
  ],
  [
    'z-image-turbo',
    'Z-Image',
    'Enhanced speed & iteration efficiency',
    '',
    'Variations',
    'Z-image',
  ],
  [
    'qwen-image-max',
    'qwen-image-max',
    'Enhanced realism & naturalness',
    '',
    'Open-source',
    'Qwen',
  ],
  [
    'qwen-image',
    'Qwen Image',
    'Open-weights Qwen for artistic styles & in-image text',
    '',
    'Open-source',
    'Qwen',
  ],
  [
    'flux-2-klein-9b',
    'Flux 2 Klein 9B',
    'Enhanced speed & real-time iteration',
    '',
    'Reference',
    'Flux',
  ],
  [
    'flux-2-max',
    'Flux 2 Max',
    'Enhanced prompt adherence & logic',
    '',
    'Reference',
    'Flux',
  ],
  [
    'flux-2-flex',
    'Flux 2 Flex',
    'For design experimentation & iteration',
    '',
    'Reference',
    'Flux',
  ],
  [
    'flux-1-dev',
    'Flux 1 Dev',
    'Enhanced style fine-tuning',
    '',
    'Variations',
    'Flux',
  ],
  [
    'flux-1.1-pro',
    'Flux 1.1 Pro',
    'Enhanced speed & efficiency',
    '',
    'Open-source',
    'Flux',
  ],
  [
    'flux-kontext-max',
    'Flux Kontext Max',
    'Enhanced prompt adherence',
    '',
    'Reference',
    'Flux',
  ],
  [
    'juggernaut-flux-pro',
    'Juggernaut Flux Pro',
    'Enhanced naturalism & fidelity',
    '',
    'Variations',
    'Flux',
  ],
  [
    'juggernaut-xl',
    'Juggernaut XL',
    'SDXL with strong realism and detail',
    '',
    'Variations',
    'SD',
  ],
  [
    'dynavision-xl',
    'DynaVision XL',
    'Stylized 3D all-in-one SDXL checkpoint',
    '',
    'Variations',
    'SD',
  ],
] as const;

const EXPECTED_ROUTE_SLUGS = [
  'gpt-image-2',
  'nano-banana-2-lite',
  'nano-banana-2',
  'byte-plus-seedream-5-pro',
  'nano-banana-pro',
  'recraft-v4',
  'wan2-7-image',
  'grok-imagine-image-2',
  'grok-imagine',
  'byte-plus-seedream-5-lite',
  'byte-plus-seedream-4-5',
  'kling-3-omni',
  'nano-banana',
  'byte-plus-seedream-4',
  'qwen-image-3',
  'qwen-image-2',
  'kling-O1',
  'flux-kontext-pro',
  'gpt-image-1-5',
  'flux-2-pro',
  'z-image',
  'qwen-image-max',
  'qwen-image',
  'flux-2-klein-9b',
  'flux-2-max',
  'flux-2-flex',
  'flux-1-dev',
  'flux-1-1-pro',
  'flux-kontext-max',
  'juggernaut-flux-pro',
  'juggernaut-xl',
  'dynavision-xl',
] as const;

// recommended-media.ts 的 src 由同一 r2Key 拼出)。
const EXPECTED_RECOMMENDATIONS = [
  [
    'gpt-image-2',
    'suite/create-image/models/2026-08-13/gpt-image-2.mp4',
    'video',
  ],
  [
    'gemini-3.1-flash-lite-image',
    'suite/create-image/models/2026-08-13/nano-banana-2-lite.mp4',
    'video',
  ],
  [
    'seedream-5.0-pro',
    'suite/create-image/models/2026-08-13/seedream-5-pro.mp4',
    'video',
  ],
] as const;

describe('CREATE_MODEL_PRESENTATION', () => {

  it('excludes retired and generic house cards', () => {
    const ids = CREATE_MODEL_PRESENTATION.map(
      (model) => model.canonicalModelId
    );

    expect(ids).not.toContain('legacy-photorealistic');
    expect(ids).not.toContain('legacy-sdxl');
    expect(ids).not.toContain('flux-2-lora-gallery-realism');
    expect(ids).not.toContain('sdxl');
  });

  it('freezes unique URL-safe route slugs in exact order', () => {
    const routeSlugs = CREATE_MODEL_PRESENTATION.map(
      (model) => model.routeSlug
    );

    expect(routeSlugs).toEqual(EXPECTED_ROUTE_SLUGS);
    expect(new Set(routeSlugs)).toHaveProperty('size', routeSlugs.length);
    /*
     * URL 段;小写老段由 LEGACY_CREATE_MODEL_SLUGS 收 302,不破链。
     */
    expect(
      routeSlugs.every((slug) => /^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/.test(slug))
    ).toBe(true);
  });

  it('freezes exactly three recommendation descriptors', () => {
    expect(
      CREATE_MODEL_PRESENTATION.flatMap((model) =>
        model.recommended
          ? [
              [
                model.canonicalModelId,
                model.recommended.r2Key,
                model.recommended.mediaType,
              ],
            ]
          : []
      )
    ).toEqual(EXPECTED_RECOMMENDATIONS);
  });
});
