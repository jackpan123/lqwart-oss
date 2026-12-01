ALTER TABLE "director_story" ADD COLUMN IF NOT EXISTS "season_no" integer;
--> statement-breakpoint
ALTER TABLE "director_story" ADD COLUMN IF NOT EXISTS "episode_no" integer;
--> statement-breakpoint
ALTER TABLE "director_story" ADD COLUMN IF NOT EXISTS "recap_text" text;
--> statement-breakpoint
ALTER TABLE "director_story" ADD COLUMN IF NOT EXISTS "cliffhanger_text" text;
--> statement-breakpoint
ALTER TABLE "director_project" ADD COLUMN IF NOT EXISTS "series_bible" text;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_director_story_episode"
  ON "director_story" ("project_id", "season_no", "episode_no")
  WHERE "episode_no" IS NOT NULL AND "deleted_at" IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_director_story_episodes"
  ON "director_story" ("project_id", "season_no", "episode_no")
  WHERE "deleted_at" IS NULL;
