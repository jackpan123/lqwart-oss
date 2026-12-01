import type { ReactNode } from 'react';

import type { TOCItemType } from '@/core/docs/toc';

/** A blog category as listed in navigation. */
export interface Category {
  slug?: string;
  title?: string;
  description?: string;
  url?: string;
  id?: string;
  image?: string;
  target?: string;
}

/**
 * A post or release note prepared for display. Field names mirror the MDX
 * frontmatter (snake_case) so pages can pass frontmatter through unchanged.
 */
export interface Post {
  // identity and links
  slug?: string;
  url?: string;
  target?: string;
  id?: string;

  // headline
  title?: string;
  description?: string;
  image?: string;
  /** Cover video (mp4). When present, cards autoplay it muted and use `image` as the poster. */
  hero_video?: string;

  // byline and dates
  author_name?: string;
  author_role?: string;
  author_image?: string;
  created_at?: string;
  date?: string;
  /** Release notes: the version the entry describes. */
  version?: string;

  // body
  /** Rendered MDX body. */
  body?: ReactNode;
  /** Raw Markdown, rendered when there is no MDX body. */
  content?: string;
  toc?: TOCItemType[];

  // grouping
  /** Category slug (see shared/blocks/blog/categories.ts); unknown slugs land in "Uncategorised". */
  category?: string;
  categories?: Category[];
  tags?: string[];
  /** Candidate for the featured row on the blog home (`featured: true`). */
  featured?: boolean;
  /** Minutes to read (frontmatter `read_minutes`, otherwise estimated from the text). */
  read_minutes?: number;
}
