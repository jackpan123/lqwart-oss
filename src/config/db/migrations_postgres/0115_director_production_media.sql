ALTER TABLE director_production_step ALTER COLUMN shot_id DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE director_production_step ALTER COLUMN shot_spec_revision_id DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE director_production_step DROP CONSTRAINT director_production_step_stage_check;
--> statement-breakpoint
ALTER TABLE director_production_step ADD CONSTRAINT director_production_step_stage_check CHECK(stage IN ('frame','frame_review','video','video_review','dialogue','dialogue_placement','lipsync','lipsync_review','composition','preview','quality_review','final_export'));
--> statement-breakpoint
ALTER TABLE director_production_step DROP CONSTRAINT director_production_step_status_check;
--> statement-breakpoint
ALTER TABLE director_production_step ADD CONSTRAINT director_production_step_status_check CHECK(status IN ('pending','ready','waiting_external','waiting_review','succeeded','failed','cancelled','stale','superseded'));
--> statement-breakpoint
ALTER TABLE director_production_step DROP CONSTRAINT director_production_step_run_id_shot_id_stage_candidate_no_key;
--> statement-breakpoint
ALTER TABLE director_production_step ADD COLUMN subject_type text NOT NULL DEFAULT 'shot';
--> statement-breakpoint
ALTER TABLE director_production_step ADD COLUMN subject_id text NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE director_production_step ADD COLUMN subject_revision text NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE director_production_step ADD COLUMN output jsonb;
--> statement-breakpoint
ALTER TABLE director_production_step ADD COLUMN supersedes_step_id text;
--> statement-breakpoint
UPDATE director_production_step SET subject_id = shot_id, subject_revision = shot_spec_revision_id;
--> statement-breakpoint
DROP INDEX IF EXISTS uq_production_step_identity;
--> statement-breakpoint
CREATE UNIQUE INDEX uq_production_step_identity ON director_production_step(run_id, subject_type, subject_id, stage, candidate_no);
--> statement-breakpoint
ALTER TABLE director_export ADD COLUMN request_key text;
--> statement-breakpoint
ALTER TABLE director_export ADD COLUMN purpose text NOT NULL DEFAULT 'preview';
--> statement-breakpoint
ALTER TABLE director_export ADD COLUMN quality_review_id text;
--> statement-breakpoint
ALTER TABLE director_export ADD COLUMN input_fingerprint text;
--> statement-breakpoint
CREATE UNIQUE INDEX uq_director_export_request ON director_export(user_id, story_id, request_key);
--> statement-breakpoint
CREATE TABLE director_dialogue_document (
  story_id text PRIMARY KEY, user_id text NOT NULL, revision integer NOT NULL DEFAULT 0,
  lines jsonb NOT NULL DEFAULT '[]'::jsonb,
  FOREIGN KEY (story_id,user_id) REFERENCES director_story(id,user_id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE director_dialogue_revision (
  id text PRIMARY KEY, story_id text NOT NULL, user_id text NOT NULL,
  line_id text NOT NULL, revision integer NOT NULL, snapshot jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (story_id,user_id) REFERENCES director_story(id,user_id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE UNIQUE INDEX uq_dialogue_line_revision ON director_dialogue_revision(story_id,line_id,revision);
--> statement-breakpoint
CREATE TABLE director_quality_review (
  id text PRIMARY KEY, user_id text NOT NULL, story_id text NOT NULL,
  subject_type text NOT NULL, subject_id text NOT NULL, input_fingerprint text NOT NULL,
  status text NOT NULL, payload jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (story_id,user_id) REFERENCES director_story(id,user_id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX idx_quality_subject ON director_quality_review(story_id,subject_type,subject_id,created_at);
--> statement-breakpoint
