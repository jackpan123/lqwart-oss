CREATE TABLE IF NOT EXISTS director_spend_quote (
  id text PRIMARY KEY,
  user_id text NOT NULL,
  story_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('spend','production_run')),

  items jsonb NOT NULL,
  total_credits integer NOT NULL CHECK (total_credits >= 0),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','confirmed','dismissed','expired')),

  ask_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  confirmed_at timestamptz,
  expires_at timestamptz NOT NULL,
  deleted_at timestamptz,

  CONSTRAINT fk_director_spend_quote_story_user
    FOREIGN KEY (story_id, user_id)
    REFERENCES director_story (id, user_id) ON DELETE CASCADE,

  CONSTRAINT uq_director_spend_quote_id_user UNIQUE (id, user_id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_director_spend_quote_story
  ON director_spend_quote (user_id, story_id, created_at);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_director_spend_quote_expiry
  ON director_spend_quote (expires_at) WHERE status = 'pending';
