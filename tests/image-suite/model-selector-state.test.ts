import { describe, expect, it } from 'vitest';

import {
  FEATURE_MENU,
  imageModelToSelectorEntry,
  PROVIDER_MENU,
} from '@/shared/blocks/image-suite/model-selector-state';
import { RECOMMENDED_MEDIA } from '@/shared/blocks/image-suite/recommended-media';
import type { ImageModel } from '@/shared/blocks/image-suite/types';

/*
 * (Reference / Variations → GalleryBold,4K / SVG → AotoBold,2K / 3K 纯文字),
 * 厂商筛选走 vendorFilter,推荐三卡的素材从 RECOMMENDED_MEDIA(R2 镜像)取。
 */
const base: ImageModel = {
  slug: 'gpt-image-2',
  routeSlug: 'gpt-image-2',
  name: 'GPT Image 2',
  tagline: 'OpenAI',
  description: "OpenAI's flagship image model",
  provider: 'openai',
  vendorFilter: 'OpenAI',
  badges: [],
  featureTags: ['Reference', '4K', '2K'],
  flags: ['New'],
  refImagesMax: 10,
  refImageMaxMb: 20,
  credits: 10,
  ratios: [],
  recommended: true,
};

describe('imageModelToSelectorEntry', () => {
  it('maps copy, vendor filter, flags and feature chips with the reference-site icons', () => {
    const entry = imageModelToSelectorEntry(base);
    expect(entry.slug).toBe('gpt-image-2');
    expect(entry.name).toBe('GPT Image 2');
    expect(entry.description).toBe("OpenAI's flagship image model");
    expect(entry.provider).toBe('openai');
    expect(entry.vendor).toBe('OpenAI');
    expect(entry.flags).toEqual(['New']);
    expect(entry.features).toEqual(['Reference', '4K', '2K']);
    expect(entry.chips).toEqual([
      { label: 'Reference', icon: 'gallery' },
      { label: '4K', icon: 'aoto' },
      { label: '2K' },
    ]);
  });

  it('attaches the mirrored recommendation media only to recommended models', () => {
    expect(imageModelToSelectorEntry(base).recommended).toBe(true);
    expect(imageModelToSelectorEntry(base).recommendedMedia).toEqual({
      src: RECOMMENDED_MEDIA['gpt-image-2'].src,
      mediaType: 'video',
    });
    const plain = imageModelToSelectorEntry({
      ...base,
      slug: 'flux-2-pro',
      recommended: false,
    });
    expect(plain.recommended).toBe(false);
    expect(plain.recommendedMedia).toBeUndefined();
  });

  it('keeps the unavailable flag for legacy rows', () => {
    expect(
      imageModelToSelectorEntry({ ...base, available: false }).available
    ).toBe(false);
  });

  it('keeps the reference-site image menus verbatim', () => {
    expect(PROVIDER_MENU[0]).toBe('All providers');
    expect(FEATURE_MENU).toEqual([
      'All features',
      'Reference',
      'Variations',
      '4K',
      'SVG',
    ]);
  });
});
