import type {
  SelectorChip,
  SelectorChipIcon,
  SelectorEntry,
} from './model-selector-entries';
import { RECOMMENDED_MEDIA } from './recommended-media';
import type { ImageModel, ModelFeatureTag } from './types';

export const PROVIDER_MENU = [
  'All providers',
  'Google',
  'Seedream',
  'LQW Art',
  'Recraft',
  'Reve',
  'Wan',
  'OpenAI',
  'xAI',
  'SD',
  'Qwen',
  'Flux',
  'Z-image',
  'Kling',
] as const;

export const FEATURE_MENU = [
  'All features',
  'Reference',
  'Variations',
  '4K',
  'SVG',
] as const;

/**
 * Variations → GalleryBold,4K / SVG → AotoBold;2K / 3K / Open-source 纯文字)。
 */
const IMAGE_FEATURE_ICONS: Partial<Record<ModelFeatureTag, SelectorChipIcon>> = {
  Reference: 'gallery',
  Variations: 'gallery',
  '4K': 'aoto',
  SVG: 'aoto',
};

/** ImageModel → 选择器通用条目(面板不认 ImageModel)。 */
export function imageModelToSelectorEntry(model: ImageModel): SelectorEntry {
  const chips: SelectorChip[] = model.featureTags.map((tag) => {
    const icon = IMAGE_FEATURE_ICONS[tag];
    return icon ? { label: tag, icon } : { label: tag };
  });
  const media = model.recommended
    ? RECOMMENDED_MEDIA[model.slug as keyof typeof RECOMMENDED_MEDIA]
    : undefined;
  return {
    slug: model.slug,
    name: model.name,
    description: model.description,
    provider: model.provider,
    vendor: model.vendorFilter,
    flags: model.flags ?? [],
    features: model.featureTags,
    chips,
    recommended: model.recommended === true,
    recommendedMedia: media
      ? { src: media.src, mediaType: media.mediaType }
      : undefined,
    available: model.available,
  };
}
