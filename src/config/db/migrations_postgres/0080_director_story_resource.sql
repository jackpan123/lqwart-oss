CREATE TABLE IF NOT EXISTS director_story_resource (
  id text PRIMARY KEY,
  user_id text NOT NULL,
  story_id text NOT NULL,

  asset_id text NOT NULL,

  resource_type text NOT NULL,

  resource_url text NOT NULL,
  resource_thumbnail_url text,
  resource_metadata jsonb,

  source text NOT NULL DEFAULT 'uploaded',
  created_at timestamptz NOT NULL DEFAULT now(),

  deleted_at timestamptz,

  CONSTRAINT fk_director_story_resource_story_user
    FOREIGN KEY (story_id, user_id)
    REFERENCES director_story (id, user_id) ON DELETE CASCADE,
  CONSTRAINT fk_director_story_resource_asset
    FOREIGN KEY (asset_id)
    REFERENCES media_asset (id) ON DELETE CASCADE
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS uq_director_story_resource_live
  ON director_story_resource (story_id, asset_id)
  WHERE deleted_at IS NULL;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_director_story_resource_story
  ON director_story_resource (story_id, user_id, created_at)
  WHERE deleted_at IS NULL;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_director_story_resource_asset
  ON director_story_resource (asset_id);
