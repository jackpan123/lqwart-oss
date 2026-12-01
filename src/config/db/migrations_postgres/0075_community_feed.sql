CREATE TABLE IF NOT EXISTS community_category (
  id text PRIMARY KEY,
  surface text NOT NULL,
  slug text NOT NULL,
  label text NOT NULL,
  blurb text NOT NULL DEFAULT '',
  icon_slug text,
  sort_order integer NOT NULL DEFAULT 0,

  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS uq_community_category_surface_slug
  ON community_category (surface, slug);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_community_category_list
  ON community_category (surface, sort_order);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS community_post (
  id text PRIMARY KEY,
  surface text NOT NULL,
  post_kind text NOT NULL,
  category_id text NOT NULL REFERENCES community_category (id) ON DELETE CASCADE,
  title text NOT NULL DEFAULT '',
  description text NOT NULL DEFAULT '',
  content_type text NOT NULL DEFAULT 'video',

  thumbnail_r2_key text NOT NULL,
  thumbnail_width integer NOT NULL,
  thumbnail_height integer NOT NULL,
  preview_r2_key text,
  preview_width integer,
  preview_height integer,
  seed_prompt text NOT NULL DEFAULT '',
  seed_references jsonb NOT NULL DEFAULT '[]'::jsonb,
  source text NOT NULL DEFAULT 'curated',
  source_template_id text,
  story_id text,
  creator_user_id text,
  sort_order integer NOT NULL DEFAULT 0,

  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ck_community_post_content_type CHECK (content_type IN ('image', 'video')),
  CONSTRAINT ck_community_post_source CHECK (source IN ('curated', 'story'))
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_community_post_feed
  ON community_post (surface, category_id, sort_order DESC, id DESC)
  WHERE published_at IS NOT NULL;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_community_post_category
  ON community_post (category_id);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS uq_community_post_source_template
  ON community_post (source_template_id)
  WHERE source_template_id IS NOT NULL;
--> statement-breakpoint

INSERT INTO community_category (id, surface, slug, label, blurb, icon_slug, sort_order, published_at)
VALUES
  ('director:trending-templates', 'director', 'trending-templates', 'Trending Templates', 'Popular picks from the community right now', 'trending-templates', 900, now()),
  ('director:short-film',         'director', 'short-film',         'Short Film',         'Self-contained stories with a beginning, middle and end',              'short-film',    890, now()),
  ('director:music-video',        'director', 'music-video',        'Music Video',        'Visuals edited to the rhythm of a song',         'music-video',   880, now()),
  ('director:ugc-ads',            'director', 'ugc-ads',            'UGC Ads',            'Presenter-led ads in a creator style',           'ugc-ads',       870, now()),
  ('director:product-ads',        'director', 'product-ads',        'Product Ads',        'Product-first commercials and demos',        'product-ads',   860, now()),
  ('director:film-trailer',       'director', 'film-trailer',       'Film Trailer',       'Teasers that set up a larger story',                'film-trailer',  850, now()),
  ('director:social-content',     'director', 'social-content',     'Social Content',     'Short pieces made for social posting',                     'social-content',840, now()),
  ('director:explainer',          'director', 'explainer',          'Explainer',          'Step-by-step explanations and how-tos',       'explainer',     830, now()),
  ('director:micro-drama',        'director', 'micro-drama',        'Micro Drama',        'Short vertical episodes built around hooks and cliffhangers', 'micro-drama',   820, now())
ON CONFLICT (id) DO NOTHING;
--> statement-breakpoint

SELECT 1;
