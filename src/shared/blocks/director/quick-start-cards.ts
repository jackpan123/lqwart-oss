/**
 * Quick Start cards: one table feeds the Director grid, the mobile carousel,
 * the full list page and the marketing page. The first entry is the featured
 * card in the grid.
 */
import {
  DIRECTOR_V2_PREFIX,
  quickStartSpec,
  type QuickStartSpec,
} from './quick-start-config';
import { STORY_TYPES, type StoryType } from './story-types';

export interface QuickStartCardDef {
  /** Stable card id (analytics / list key); differs from `type` for historical reasons. */
  id: string;
  type: StoryType;
  badge?: 'New';
  /** Card subtitle (separate from the dialog subtitle). */
  description: string;
  posterKey: string;
  videoKey: string;
  poster3x4Key: string;
  video3x4Key: string;
  posterMobileKey?: string;
  config: QuickStartSpec;
}

const media = (type: StoryType) => ({
  posterKey: `${DIRECTOR_V2_PREFIX}/quick-starts/${type}.webp`,
  videoKey: `${DIRECTOR_V2_PREFIX}/quick-starts/${type}.mp4`,
  poster3x4Key: `${DIRECTOR_V2_PREFIX}/quick-starts/${type}-3x4.webp`,
  video3x4Key: `${DIRECTOR_V2_PREFIX}/quick-starts/${type}-3x4.mp4`,
});

export const QUICK_START_CARDS: QuickStartCardDef[] = [
  {
    id: 'qs-short-film',
    type: 'short-film',
    description: 'A complete story in minutes',
    ...media('short-film'),
    config: quickStartSpec('short-film'),
  },
  {
    id: 'qs-9',
    type: 'music-video',
    badge: 'New',
    description: 'Visuals cut to your track',
    ...media('music-video'),
    config: quickStartSpec('music-video'),
  },
  {
    id: 'qs-4',
    type: 'product-ads',
    description: 'Put the product centre stage',
    ...media('product-ads'),
    config: quickStartSpec('product-ads'),
  },
  {
    id: 'video-clone',
    type: 'video-clone',
    badge: 'New',
    description: 'Rework an existing ad with your product or cast',
    ...media('video-clone'),
    posterMobileKey: `${DIRECTOR_V2_PREFIX}/quick-starts/video-clone-mobile.webp`,
    config: quickStartSpec('video-clone'),
  },
  {
    id: 'qs-10',
    type: 'social-content',
    description: 'Creator-style clips ready to post',
    ...media('social-content'),
    config: quickStartSpec('social-content'),
  },
  {
    id: 'qs-ugc',
    type: 'ugc-ads',
    description: 'A presenter showing your product',
    ...media('ugc-ads'),
    config: quickStartSpec('ugc-ads'),
  },
  {
    id: 'qs-2',
    type: 'micro-drama',
    description: 'A vertical series in short episodes',
    ...media('micro-drama'),
    config: quickStartSpec('micro-drama'),
  },
  {
    id: 'qs-3',
    type: 'branding-ads',
    description: 'Values and mood first, product second',
    ...media('branding-ads'),
    config: quickStartSpec('branding-ads'),
  },
  {
    id: 'qs-8',
    type: 'explainer',
    description: 'Explain a topic step by step',
    ...media('explainer'),
    config: quickStartSpec('explainer'),
  },
  {
    id: 'qs-6',
    type: 'film-trailer',
    description: 'Sell the world of a film',
    ...media('film-trailer'),
    config: quickStartSpec('film-trailer'),
  },
];

/**
 * 走 3x4 竖版素材,标题/图标从 STORY_TYPES 取。营销页要接的时候直接读这只,
 * 不要再抄一份品类表。
 */
export const HOMEPAGE_QUICK_START_CARDS = QUICK_START_CARDS.map((card) => ({
  id: card.id,
  type: card.type,
  title: STORY_TYPES[card.type].label,
  icon: STORY_TYPES[card.type].icon,
  badge: card.badge,
  description: card.description,
  posterKey: card.poster3x4Key,
  videoKey: card.video3x4Key,
  posterMobileKey: card.posterMobileKey,
  config: card.config,
}));

export function quickStartCard(type: StoryType): QuickStartCardDef | undefined {
  return QUICK_START_CARDS.find((card) => card.type === type);
}
