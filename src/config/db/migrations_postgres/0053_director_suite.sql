CREATE TABLE IF NOT EXISTS director_project (
  id text PRIMARY KEY,
  user_id text NOT NULL,
  name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,

  CONSTRAINT uq_director_project_id_user UNIQUE (id, user_id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_director_project_user
  ON director_project (user_id, updated_at);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS director_story (
  id text PRIMARY KEY,
  user_id text NOT NULL,
  project_id text NOT NULL,
  title text NOT NULL DEFAULT '',
  brief text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,

  CONSTRAINT fk_director_story_project_user
    FOREIGN KEY (project_id, user_id)
    REFERENCES director_project (id, user_id) ON DELETE CASCADE,

  CONSTRAINT uq_director_story_id_user UNIQUE (id, user_id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_director_story_project
  ON director_story (project_id, created_at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_director_story_user
  ON director_story (user_id, updated_at);
