CREATE TABLE director_episode_preparation (
 id text PRIMARY KEY,
 user_id text NOT NULL,
 story_id text NOT NULL UNIQUE,
 input_hash text NOT NULL,
 manifest jsonb NOT NULL,
 state text NOT NULL DEFAULT 'preparing' CHECK (state IN ('preparing','running','failed','cancelled')),
 progress jsonb NOT NULL DEFAULT '{}'::jsonb,
 budget_started_at timestamptz NOT NULL DEFAULT now(),
 lease_token text,
 lease_until timestamptz,
 run_id text,
 error text,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT fk_episode_preparation_story_user FOREIGN KEY (story_id,user_id) REFERENCES director_story(id,user_id) ON DELETE CASCADE
);
