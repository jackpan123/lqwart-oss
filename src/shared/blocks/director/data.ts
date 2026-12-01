/**
 * Miscellaneous data for the Director entry page. Quick Start cards live in
 * quick-start-cards.ts; hero chips live in src/config/agent/director-chat-samples.ts.
 */
import {
  Clapperboard,
  Film,
  MonitorPlay,
  Music,
  Package,
  Share2,
  Smartphone,
  Sparkles,
  Tv,
} from 'lucide-react';

import type { DirectorChipItem, DirectorExampleProject } from './types';

/** Media key prefix for Director showcase assets (resolved via assetUrl). */
export const DIRECTOR_ASSET_PREFIX = 'suite/presets/director/v1';

/** Read-only example projects shown in the projects row (none bundled). */
export const EXAMPLE_PROJECTS: DirectorExampleProject[] = [];

/**
 * Fallback openers for unknown `?quickStart=` slugs (old bookmarks, typos):
 * instead of opening the dialog, prefill the hero composer with a starter line.
 */
export const QUICK_START_SEEDS: Record<string, string> = {
  'ad-remake': 'Remake this ad in a new style: ',
  'brand-film': 'Create a brand film for ',
  podcast: 'Create a podcast-style video about ',
  workflow: 'Create a video about ',
};

/** Category chips above the Inspirations feed. */
export const INSPIRATION_CHIPS: DirectorChipItem[] = [
  { key: 'trending', label: 'Trending Templates', icon: Sparkles },
  { key: 'short-film', label: 'Short Film', icon: Clapperboard },
  { key: 'music-video', label: 'Music Video', icon: Music },
  { key: 'ugc-ads', label: 'UGC Ads', icon: Smartphone },
  { key: 'product-ads', label: 'Product Ads', icon: Package },
  { key: 'film-trailer', label: 'Film Trailer', icon: Film },
  { key: 'social-content', label: 'Social Content', icon: Share2 },
  { key: 'explainer', label: 'Explainer', icon: MonitorPlay },
  { key: 'micro-drama', label: 'Micro Drama', icon: Tv },
];
