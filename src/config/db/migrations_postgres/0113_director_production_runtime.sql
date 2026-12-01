CREATE TABLE IF NOT EXISTS director_production_run (
 id text PRIMARY KEY, user_id text NOT NULL, story_id text NOT NULL,
 billing_owner_type text NOT NULL CHECK(billing_owner_type IN ('user','organization')), billing_owner_id text NOT NULL,
 request_key text NOT NULL, request_hash text NOT NULL, settings jsonb NOT NULL,
 status text NOT NULL DEFAULT 'running' CHECK (status IN ('running','waiting_review','paused','succeeded','cancelled','stale')),
 budget_limit integer NOT NULL CHECK (budget_limit > 0), committed_credits integer NOT NULL DEFAULT 0 CHECK (committed_credits >= 0),
 last_seq integer NOT NULL DEFAULT 0, generation integer NOT NULL DEFAULT 0,
 lease_until timestamptz, next_wake_at timestamptz, error text, cancel_requested_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY (story_id,user_id) REFERENCES director_story(id,user_id) ON DELETE CASCADE,
 UNIQUE(user_id,story_id,request_key), UNIQUE(id,user_id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS uq_production_active_story ON director_production_run(story_id) WHERE status IN ('running','waiting_review','paused');
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_production_wake ON director_production_run(status,next_wake_at);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS director_production_step (
 id text PRIMARY KEY, run_id text NOT NULL REFERENCES director_production_run(id) ON DELETE CASCADE,
 shot_id text NOT NULL REFERENCES director_shot(id), shot_spec_revision_id text NOT NULL,
 stage text NOT NULL CHECK(stage IN ('frame','frame_review','video','video_review')),
 candidate_no integer NOT NULL DEFAULT 1 CHECK(candidate_no > 0),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','ready','waiting_external','waiting_review','succeeded','failed','cancelled','stale')),
 input jsonb NOT NULL, input_hash text NOT NULL, job_id text UNIQUE REFERENCES job(id), result_version_id text, error text,
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(run_id,shot_id,stage,candidate_no)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_production_step_run ON director_production_step(run_id,status);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS director_production_dependency (
 upstream_id text NOT NULL REFERENCES director_production_step(id) ON DELETE CASCADE,
 downstream_id text NOT NULL REFERENCES director_production_step(id) ON DELETE CASCADE,
 output_slot text NOT NULL, PRIMARY KEY(upstream_id,downstream_id), CHECK(upstream_id <> downstream_id)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS director_production_event (
 run_id text NOT NULL REFERENCES director_production_run(id) ON DELETE CASCADE,
 seq integer NOT NULL, kind text NOT NULL, payload jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(run_id,seq)
);
