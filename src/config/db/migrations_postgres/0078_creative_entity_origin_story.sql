ALTER TABLE "creative_entity"
  ADD COLUMN IF NOT EXISTS "origin_story_id" text;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_creative_entity_origin_story"
  ON "creative_entity" ("origin_story_id")
  WHERE "origin_story_id" IS NOT NULL;
