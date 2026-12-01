CREATE TABLE IF NOT EXISTS director_agent_session (
  id text PRIMARY KEY,
  user_id text NOT NULL,
  story_id text NOT NULL,

  status text NOT NULL DEFAULT 'active',

  agent_model text NOT NULL,

  auto_mode jsonb,
  conversation_summary text,
  scratchpad jsonb,

  last_seq integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fk_director_agent_session_story_user
    FOREIGN KEY (story_id, user_id)
    REFERENCES director_story (id, user_id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS uq_director_agent_session_id_user
  ON director_agent_session (id, user_id);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS uq_director_agent_session_active
  ON director_agent_session (story_id)
  WHERE status = 'active';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_director_agent_session_story
  ON director_agent_session (story_id, created_at);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS director_agent_event (
  id text PRIMARY KEY,
  user_id text NOT NULL,
  session_id text NOT NULL,
  seq integer NOT NULL,
  message_id text,

  kind text NOT NULL,
  payload jsonb,
  rendered boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fk_director_agent_event_session_user
    FOREIGN KEY (session_id, user_id)
    REFERENCES director_agent_session (id, user_id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS uq_director_agent_event_seq
  ON director_agent_event (session_id, seq);
