CREATE TABLE IF NOT EXISTS director_scene (
  id text PRIMARY KEY,
  user_id text NOT NULL,
  story_id text NOT NULL,

  sort_order text COLLATE "C" NOT NULL,
  description text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,

  CONSTRAINT fk_director_scene_story_user
    FOREIGN KEY (story_id, user_id)
    REFERENCES director_story (id, user_id) ON DELETE CASCADE,

  CONSTRAINT uq_director_scene_id_user UNIQUE (id, user_id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_director_scene_story
  ON director_scene (story_id, sort_order);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS director_shot (
  id text PRIMARY KEY,
  user_id text NOT NULL,
  story_id text NOT NULL,
  scene_id text NOT NULL,

  sort_order text COLLATE "C" NOT NULL,

  active_version_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  CONSTRAINT fk_director_shot_scene_user
    FOREIGN KEY (scene_id, user_id)
    REFERENCES director_scene (id, user_id) ON DELETE CASCADE,
  CONSTRAINT uq_director_shot_id_user UNIQUE (id, user_id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_director_shot_scene
  ON director_shot (scene_id, sort_order);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_director_shot_story
  ON director_shot (story_id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS director_shot_version (
  id text PRIMARY KEY,
  user_id text NOT NULL,
  story_id text NOT NULL,
  shot_id text NOT NULL,

  type text NOT NULL DEFAULT 'video',

  source text NOT NULL DEFAULT 'uploaded',
  resource_url text NOT NULL,
  resource_thumbnail_url text,
  resource_metadata jsonb,

  job_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  CONSTRAINT fk_director_shot_version_shot_user
    FOREIGN KEY (shot_id, user_id)
    REFERENCES director_shot (id, user_id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_director_shot_version_shot
  ON director_shot_version (shot_id, created_at);
