ALTER TABLE director_scene ADD COLUMN IF NOT EXISTS production_plan jsonb;

--> statement-breakpoint
ALTER TABLE director_scene ADD COLUMN IF NOT EXISTS production_review jsonb;
