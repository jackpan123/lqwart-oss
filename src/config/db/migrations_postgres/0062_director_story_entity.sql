CREATE TABLE IF NOT EXISTS director_story_entity (
  id text PRIMARY KEY,
  user_id text NOT NULL,
  story_id text NOT NULL,
  entity_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT fk_director_story_entity_story_user
    FOREIGN KEY (story_id, user_id)
    REFERENCES director_story (id, user_id) ON DELETE CASCADE,

  CONSTRAINT fk_director_story_entity_entity
    FOREIGN KEY (entity_id)
    REFERENCES creative_entity (id) ON DELETE CASCADE,

  CONSTRAINT uq_director_story_entity UNIQUE (story_id, entity_id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_director_story_entity_story
  ON director_story_entity (story_id, created_at);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_director_story_entity_entity
  ON director_story_entity (entity_id);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_director_shot_version_story
  ON director_shot_version (user_id, story_id);
