CREATE TABLE IF NOT EXISTS director_clip (
  id text PRIMARY KEY,
  user_id text NOT NULL,
  story_id text NOT NULL,

  track_id text NOT NULL,

  kind text NOT NULL,
  shot_id text,
  resource_url text,

  resource_type text,
  sort_order text NOT NULL COLLATE "C",
  timeline_start_ms integer NOT NULL DEFAULT 0,

  duration_ms integer,
  source_in_ms integer,
  source_out_ms integer,
  speed double precision NOT NULL DEFAULT 1,
  text text,

  style jsonb,

  position jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  CONSTRAINT fk_director_clip_story_user
    FOREIGN KEY (story_id, user_id)
    REFERENCES director_story (id, user_id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS uq_director_clip_id_user
  ON director_clip (id, user_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_director_clip_track
  ON director_clip (track_id, sort_order);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_director_clip_story
  ON director_clip (story_id);
