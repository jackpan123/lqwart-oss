CREATE TABLE IF NOT EXISTS director_series_doc (
  id text PRIMARY KEY,
  user_id text NOT NULL,
  project_id text NOT NULL,
  title text NOT NULL DEFAULT '',
  outline text NOT NULL DEFAULT '',
  full_text text NOT NULL DEFAULT '',
  parsed_json jsonb,
  episode_count integer,
  episode_seconds integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT uq_director_series_doc_project UNIQUE (project_id),

  CONSTRAINT uq_director_series_doc_id_user UNIQUE (id, user_id),

  CONSTRAINT fk_director_series_doc_project_user
    FOREIGN KEY (project_id, user_id)
    REFERENCES director_project (id, user_id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_director_series_doc_user
  ON director_series_doc (user_id, updated_at);
