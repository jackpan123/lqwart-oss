CREATE TABLE IF NOT EXISTS director_export (
  id text PRIMARY KEY,
  user_id text NOT NULL,
  story_id text NOT NULL,

  status text NOT NULL DEFAULT 'queued',

  format jsonb NOT NULL,

  snapshot jsonb NOT NULL,
  output_key text,
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fk_director_export_story_user
    FOREIGN KEY (story_id, user_id)
    REFERENCES director_story (id, user_id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS uq_director_export_active
  ON director_export (story_id)
  WHERE status IN ('queued', 'running');
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_director_export_story
  ON director_export (story_id, created_at);
