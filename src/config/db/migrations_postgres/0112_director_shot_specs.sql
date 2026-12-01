ALTER TABLE creative_entity ADD COLUMN IF NOT EXISTS current_version_id text;
--> statement-breakpoint
ALTER TABLE director_shot ADD COLUMN IF NOT EXISTS current_spec_revision_id text;
--> statement-breakpoint
ALTER TABLE director_shot_version ADD COLUMN IF NOT EXISTS shot_spec_revision_id text;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS creative_entity_version (
  id text PRIMARY KEY,
  user_id text NOT NULL,
  entity_id text NOT NULL REFERENCES creative_entity(id) ON DELETE RESTRICT,
  revision integer NOT NULL CHECK (revision > 0),
  input_hash text NOT NULL,
  spec jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS uq_creative_entity_version_revision ON creative_entity_version(entity_id, revision);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS uq_creative_entity_version_hash ON creative_entity_version(entity_id, input_hash);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_creative_entity_version_user ON creative_entity_version(user_id, entity_id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS director_shot_spec_revision (
  id text PRIMARY KEY,
  user_id text NOT NULL,
  story_id text NOT NULL,
  shot_id text NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  input_hash text NOT NULL,
  spec jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fk_director_shot_spec_shot_user FOREIGN KEY (shot_id, user_id) REFERENCES director_shot(id, user_id) ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS uq_director_shot_spec_revision ON director_shot_spec_revision(shot_id, revision);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS uq_director_shot_spec_hash ON director_shot_spec_revision(shot_id, input_hash);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_director_shot_spec_story ON director_shot_spec_revision(user_id, story_id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS creative_entity_version_voice (
  version_id text NOT NULL REFERENCES creative_entity_version(id) ON DELETE CASCADE,
  voice_asset_id text NOT NULL REFERENCES user_voice(id) ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS uq_creative_entity_version_voice ON creative_entity_version_voice(version_id, voice_asset_id);
