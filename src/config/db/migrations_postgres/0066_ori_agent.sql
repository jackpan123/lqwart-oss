CREATE TABLE IF NOT EXISTS ori_session (
  id text PRIMARY KEY,
  user_id text NOT NULL,

  title text,

  title_source text NOT NULL DEFAULT 'agent',

  status text NOT NULL DEFAULT 'active',
  deleted_at timestamptz,

  agent_model text NOT NULL,

  auto_mode jsonb,
  conversation_summary text,

  scratchpad jsonb,

  last_seq integer NOT NULL DEFAULT 0,
  last_activity_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS uq_ori_session_id_user
  ON ori_session (id, user_id);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_ori_session_user_activity
  ON ori_session (user_id, last_activity_at DESC)
  WHERE deleted_at IS NULL;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS ori_event (
  id text PRIMARY KEY,
  user_id text NOT NULL,
  session_id text NOT NULL,
  seq integer NOT NULL,
  message_id text,

  kind text NOT NULL,
  payload jsonb,
  rendered boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fk_ori_event_session_user
    FOREIGN KEY (session_id, user_id)
    REFERENCES ori_session (id, user_id) ON DELETE CASCADE
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS uq_ori_event_seq
  ON ori_event (session_id, seq);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_ori_event_session_seq
  ON ori_event (session_id, seq);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS ori_generation (
  id text PRIMARY KEY,
  user_id text NOT NULL,
  session_id text NOT NULL,

  message_id text,

  proposal_id text NOT NULL,

  job_id text,
  form_id text NOT NULL,
  tool_slug text,
  model_slug text,
  media_type text,

  quoted_credits integer,

  state text NOT NULL DEFAULT 'proposed',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fk_ori_generation_session_user
    FOREIGN KEY (session_id, user_id)
    REFERENCES ori_session (id, user_id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS uq_ori_generation_proposal
  ON ori_generation (proposal_id);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS uq_ori_generation_job
  ON ori_generation (job_id)
  WHERE job_id IS NOT NULL;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_ori_generation_session
  ON ori_generation (session_id, created_at);
