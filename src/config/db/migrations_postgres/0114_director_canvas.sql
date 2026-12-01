CREATE TABLE IF NOT EXISTS director_canvas_document (
  story_id text PRIMARY KEY,
  user_id text NOT NULL,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  document jsonb NOT NULL,
  inputs jsonb NOT NULL,
  commands jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (story_id, user_id) REFERENCES director_story(id, user_id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS director_canvas_execution (
  id text PRIMARY KEY,
  story_id text NOT NULL,
  user_id text NOT NULL,
  node_id text NOT NULL,
  input_revision integer NOT NULL CHECK (input_revision > 0),
  request_key text NOT NULL,
  input_hash text NOT NULL,
  submission jsonb NOT NULL,
  acceptance_state text NOT NULL DEFAULT 'prepared' CHECK (acceptance_state IN ('prepared', 'unknown', 'rejected', 'accepted')),
  job_id text REFERENCES job(id),
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (story_id, user_id) REFERENCES director_story(id, user_id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS uq_canvas_execution_request ON director_canvas_execution(story_id, node_id, request_key);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS uq_canvas_execution_job ON director_canvas_execution(job_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_canvas_execution_story ON director_canvas_execution(story_id, created_at);
