ALTER TABLE "job_attempt" ADD COLUMN "dispatch_state" text DEFAULT 'DISPATCHED' NOT NULL;--> statement-breakpoint
ALTER TABLE "job_attempt" ADD COLUMN "dispatch_generation" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "job_attempt" ADD COLUMN "task_name" text;--> statement-breakpoint
ALTER TABLE "job_attempt" ADD COLUMN "dispatch_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "job_attempt" ADD COLUMN "next_dispatch_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "job_attempt" ADD COLUMN "last_dispatch_error" text;--> statement-breakpoint
ALTER TABLE "job_attempt" ADD COLUMN "enqueued_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "job_attempt" ADD COLUMN "dispatch_lease_token" text;--> statement-breakpoint
ALTER TABLE "job_attempt" ADD COLUMN "dispatch_lease_until" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "idx_job_attempt_dispatch_pending" ON "job_attempt" USING btree ("next_dispatch_at") WHERE "job_attempt"."dispatch_state" = 'PENDING';--> statement-breakpoint
CREATE INDEX "idx_job_attempt_dispatch_lease" ON "job_attempt" USING btree ("dispatch_lease_until") WHERE "job_attempt"."dispatch_state" = 'DISPATCHING';--> statement-breakpoint
CREATE INDEX "idx_job_attempt_dispatch_enqueued" ON "job_attempt" USING btree ("enqueued_at") WHERE "job_attempt"."dispatch_state" = 'ENQUEUED';--> statement-breakpoint
ALTER TABLE "job_attempt" ADD CONSTRAINT "ck_job_attempt_dispatch_state" CHECK ("job_attempt"."dispatch_state" IN ('PENDING', 'ENQUEUED', 'DISPATCHING', 'DISPATCHED', 'FAILED'));
