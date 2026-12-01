/**
 * Director story types: the single source of truth for the `?quickStart=`
 * deep-link values. Keeping them in one union makes any rename a type error.
 */
import {
  IconIconsaxAd,
  IconIconsaxAiCutScissors,
  IconIconsaxAiTv,
  IconIconsaxAiUgcAds,
  IconIconsaxNailPolish,
  IconIconsaxSpeaker,
  IconIconsaxTeacher,
  IconMusic2Fill,
  IconVideoClone,
  IconVideoPlayFill,
  type StoryTypeIcon,
} from './story-type-icons';

/** Story type ids; these are the `?quickStart=` deep-link values. */
export type StoryType =
  | 'video-clone'
  | 'short-film'
  | 'music-video'
  | 'ugc-ads'
  | 'product-ads'
  | 'film-trailer'
  | 'social-content'
  | 'branding-ads'
  | 'explainer'
  | 'micro-drama';

export interface StoryTypeMeta {
  label: string;
  icon: StoryTypeIcon;
}

/** Display label and icon per story type. */
export const STORY_TYPES: Record<StoryType, StoryTypeMeta> = {
  'video-clone': { label: 'Ad Remake', icon: IconVideoClone },
  'short-film': { label: 'Short Film', icon: IconVideoPlayFill },
  'music-video': { label: 'Music Video', icon: IconMusic2Fill },
  'ugc-ads': { label: 'UGC Ads', icon: IconIconsaxSpeaker },
  'product-ads': { label: 'Product Ads', icon: IconIconsaxNailPolish },
  'film-trailer': { label: 'Film Trailer', icon: IconIconsaxAiCutScissors },
  'social-content': { label: 'Social Content', icon: IconIconsaxAiUgcAds },
  'branding-ads': { label: 'Brand Film', icon: IconIconsaxAd },
  explainer: { label: 'Explainer', icon: IconIconsaxTeacher },
  'micro-drama': { label: 'Micro Drama', icon: IconIconsaxAiTv },
};

/** Narrow an external slug to a StoryType; unknown values return null. */
export function toStoryType(raw: string | null | undefined): StoryType | null {
  if (!raw) return null;
  return raw in STORY_TYPES ? (raw as StoryType) : null;
}
