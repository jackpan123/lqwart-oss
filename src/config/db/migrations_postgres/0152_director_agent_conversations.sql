ALTER TABLE "director_agent_session" ADD COLUMN "title" text;
--> statement-breakpoint
ALTER TABLE "director_agent_session" ADD COLUMN "is_primary" boolean NOT NULL DEFAULT true;
--> statement-breakpoint
DROP INDEX "uq_director_agent_session_active";
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_director_agent_session_primary" ON "director_agent_session" ("story_id") WHERE "status" = 'active' AND "is_primary" = true;
