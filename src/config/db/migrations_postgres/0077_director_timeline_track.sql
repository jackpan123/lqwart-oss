ALTER TABLE director_clip
  ADD COLUMN IF NOT EXISTS seed_placeholder boolean NOT NULL DEFAULT false;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS director_timeline_track (
  id text PRIMARY KEY,
  user_id text NOT NULL,
  story_id text NOT NULL,

  track_id text NOT NULL,

  muted boolean NOT NULL DEFAULT false,

  hidden boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fk_director_timeline_track_story_user
    FOREIGN KEY (story_id, user_id)
    REFERENCES director_story (id, user_id) ON DELETE CASCADE
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS uq_director_timeline_track_track_id
  ON director_timeline_track (track_id);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_director_timeline_track_story
  ON director_timeline_track (story_id, user_id);
