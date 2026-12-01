CREATE TABLE "canonical_model" (
	"id" text PRIMARY KEY NOT NULL,
	"family" text NOT NULL,
	"display_name" text NOT NULL,
	"media_type" text NOT NULL,
	"capabilities" text,
	"status" text DEFAULT 'live' NOT NULL,
	"safety_tier" text DEFAULT 'standard' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ck_canonical_model_status" CHECK ("canonical_model"."status" IN ('live', 'hidden', 'deprecated')),
	CONSTRAINT "ck_canonical_model_media_type" CHECK ("canonical_model"."media_type" IN ('image', 'video', 'audio'))
);
--> statement-breakpoint
CREATE TABLE "credit_reservation" (
	"id" text PRIMARY KEY NOT NULL,
	"owner_type" text DEFAULT 'user' NOT NULL,
	"owner_id" text NOT NULL,
	"job_id" text NOT NULL,
	"step_id" text,
	"credits" integer NOT NULL,
	"state" text DEFAULT 'HELD' NOT NULL,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ck_credit_reservation_state" CHECK ("credit_reservation"."state" IN ('HELD', 'CAPTURED', 'RELEASED', 'REVERSED')),
	CONSTRAINT "ck_credit_reservation_amount" CHECK ("credit_reservation"."credits" > 0),
	CONSTRAINT "ck_credit_reservation_owner_type" CHECK ("credit_reservation"."owner_type" IN ('user', 'organization'))
);
--> statement-breakpoint
CREATE TABLE "credit_reservation_entry" (
	"id" text PRIMARY KEY NOT NULL,
	"reservation_id" text NOT NULL,
	"entry_type" text NOT NULL,
	"credits" integer NOT NULL,
	"detail" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ck_credit_reservation_entry_type" CHECK ("credit_reservation_entry"."entry_type" IN ('reserve', 'capture', 'release', 'reverse'))
);
--> statement-breakpoint
CREATE TABLE "dlq_record" (
	"id" text PRIMARY KEY NOT NULL,
	"job_id" text,
	"source" text NOT NULL,
	"reason" text NOT NULL,
	"payload" text,
	"replayed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "job" (
	"id" text PRIMARY KEY NOT NULL,
	"owner_type" text DEFAULT 'user' NOT NULL,
	"owner_id" text NOT NULL,
	"created_by_user_id" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"request_hash" text NOT NULL,
	"capability" text NOT NULL,
	"media_type" text NOT NULL,
	"canonical_model_id" text NOT NULL,
	"provider_route" text,
	"price_version" text NOT NULL,
	"credits_charged" integer NOT NULL,
	"reservation_id" text,
	"input" text NOT NULL,
	"state" text DEFAULT 'ACCEPTED' NOT NULL,
	"cancel_requested" boolean DEFAULT false NOT NULL,
	"attempt_count" integer DEFAULT 0 NOT NULL,
	"current_instance_id" text,
	"deadline_at" timestamp with time zone NOT NULL,
	"resume_ttl_at" timestamp with time zone,
	"terminal_at" timestamp with time zone,
	"error_code" text,
	"error_message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ck_job_owner_type" CHECK ("job"."owner_type" IN ('user', 'organization')),
	CONSTRAINT "ck_job_state" CHECK ("job"."state" IN ('ACCEPTED', 'QUEUED', 'DISPATCHING', 'RUNNING', 'RECONCILING', 'QUARANTINED', 'SUSPENDED', 'SUCCEEDED', 'FAILED', 'CANCELED', 'EXPIRED'))
);
--> statement-breakpoint
CREATE TABLE "job_attempt" (
	"id" text PRIMARY KEY NOT NULL,
	"job_id" text NOT NULL,
	"step_id" text NOT NULL,
	"attempt_no" integer NOT NULL,
	"provider_slug" text NOT NULL,
	"provider_route" text NOT NULL,
	"provider_task_id" text,
	"state" text DEFAULT 'DISPATCHING' NOT NULL,
	"request_snapshot" text,
	"response_snapshot" text,
	"cost_unit" text,
	"cost_quantity" double precision,
	"provider_cost_usd" double precision,
	"error_code" text,
	"error_message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ck_job_attempt_state" CHECK ("job_attempt"."state" IN ('DISPATCHING', 'RUNNING', 'SUCCEEDED', 'FAILED', 'EXPIRED', 'UNKNOWN'))
);
--> statement-breakpoint
CREATE TABLE "job_event" (
	"id" text PRIMARY KEY NOT NULL,
	"job_id" text NOT NULL,
	"kind" text NOT NULL,
	"detail" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "job_step" (
	"id" text PRIMARY KEY NOT NULL,
	"job_id" text NOT NULL,
	"step_no" integer NOT NULL,
	"stage" text DEFAULT 'main' NOT NULL,
	"state" text DEFAULT 'ACCEPTED' NOT NULL,
	"reservation_id" text,
	"input" text,
	"output" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ck_job_step_state" CHECK ("job_step"."state" IN ('ACCEPTED', 'QUEUED', 'DISPATCHING', 'RUNNING', 'RECONCILING', 'QUARANTINED', 'SUSPENDED', 'SUCCEEDED', 'FAILED', 'CANCELED', 'EXPIRED'))
);
--> statement-breakpoint
CREATE TABLE "kernel_outbox" (
	"id" text PRIMARY KEY NOT NULL,
	"job_id" text NOT NULL,
	"kind" text NOT NULL,
	"payload" text NOT NULL,
	"claim_token" text,
	"claimed_until" timestamp with time zone,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "media_asset" (
	"id" text PRIMARY KEY NOT NULL,
	"job_id" text,
	"attempt_id" text,
	"owner_type" text DEFAULT 'user' NOT NULL,
	"owner_id" text NOT NULL,
	"r2_key" text NOT NULL,
	"content_type" text NOT NULL,
	"bytes" bigint,
	"width" integer,
	"height" integer,
	"duration_ms" integer,
	"sha256" text,
	"state" text DEFAULT 'STORED' NOT NULL,
	"lineage" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ck_media_asset_state" CHECK ("media_asset"."state" IN ('STORED', 'MODERATED', 'QUARANTINED', 'DELETED')),
	CONSTRAINT "ck_media_asset_owner_type" CHECK ("media_asset"."owner_type" IN ('user', 'organization'))
);
--> statement-breakpoint
CREATE TABLE "model_price" (
	"id" text PRIMARY KEY NOT NULL,
	"canonical_model_id" text NOT NULL,
	"credits" integer NOT NULL,
	"unit" text DEFAULT 'job' NOT NULL,
	"unit_cost_usd_est" double precision,
	"effective_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ck_model_price_credits" CHECK ("model_price"."credits" > 0),
	CONSTRAINT "ck_model_price_unit" CHECK ("model_price"."unit" IN ('job', 'image', 'second'))
);
--> statement-breakpoint
CREATE TABLE "model_provider_route" (
	"id" text PRIMARY KEY NOT NULL,
	"canonical_model_id" text NOT NULL,
	"provider_slug" text NOT NULL,
	"provider_model_id" text NOT NULL,
	"priority" integer DEFAULT 100 NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"constraints" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "validation_probe" (
	"id" text PRIMARY KEY NOT NULL,
	"mechanism" text NOT NULL,
	"scheduled_at" bigint NOT NULL,
	"target_fire_at" bigint NOT NULL,
	"fired_at" bigint,
	"deliveries" integer DEFAULT 0 NOT NULL,
	"note" text
);
--> statement-breakpoint
CREATE TABLE "webhook_inbox" (
	"id" text PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"provider_event_id" text NOT NULL,
	"job_id" text,
	"event_type" text,
	"payload" text,
	"payload_r2_key" text,
	"signature_ok" boolean DEFAULT true NOT NULL,
	"processed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "credit_reservation" ADD CONSTRAINT "credit_reservation_job_id_job_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."job"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_reservation_entry" ADD CONSTRAINT "credit_reservation_entry_reservation_id_credit_reservation_id_fk" FOREIGN KEY ("reservation_id") REFERENCES "public"."credit_reservation"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dlq_record" ADD CONSTRAINT "dlq_record_job_id_job_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."job"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job" ADD CONSTRAINT "job_created_by_user_id_user_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_attempt" ADD CONSTRAINT "job_attempt_job_id_job_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."job"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_attempt" ADD CONSTRAINT "job_attempt_step_id_job_step_id_fk" FOREIGN KEY ("step_id") REFERENCES "public"."job_step"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_event" ADD CONSTRAINT "job_event_job_id_job_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."job"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_step" ADD CONSTRAINT "job_step_job_id_job_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."job"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kernel_outbox" ADD CONSTRAINT "kernel_outbox_job_id_job_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."job"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_asset" ADD CONSTRAINT "media_asset_job_id_job_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."job"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "model_price" ADD CONSTRAINT "model_price_canonical_model_id_canonical_model_id_fk" FOREIGN KEY ("canonical_model_id") REFERENCES "public"."canonical_model"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "model_provider_route" ADD CONSTRAINT "model_provider_route_canonical_model_id_canonical_model_id_fk" FOREIGN KEY ("canonical_model_id") REFERENCES "public"."canonical_model"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_canonical_model_media_status" ON "canonical_model" USING btree ("media_type","status");--> statement-breakpoint
CREATE INDEX "idx_credit_reservation_owner_state" ON "credit_reservation" USING btree ("owner_id","state");--> statement-breakpoint
CREATE INDEX "idx_credit_reservation_job" ON "credit_reservation" USING btree ("job_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_credit_reservation_entry_type" ON "credit_reservation_entry" USING btree ("reservation_id","entry_type");--> statement-breakpoint
CREATE INDEX "idx_dlq_record_job" ON "dlq_record" USING btree ("job_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_job_owner_idempotency" ON "job" USING btree ("owner_type","owner_id","idempotency_key");--> statement-breakpoint
CREATE INDEX "idx_job_state_deadline" ON "job" USING btree ("state","deadline_at");--> statement-breakpoint
CREATE INDEX "idx_job_owner_created" ON "job" USING btree ("owner_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_job_attempt_provider_task" ON "job_attempt" USING btree ("provider_route","provider_task_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_job_attempt_step_no" ON "job_attempt" USING btree ("step_id","attempt_no");--> statement-breakpoint
CREATE INDEX "idx_job_attempt_job" ON "job_attempt" USING btree ("job_id");--> statement-breakpoint
CREATE INDEX "idx_job_event_job" ON "job_event" USING btree ("job_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_job_step_no" ON "job_step" USING btree ("job_id","step_no");--> statement-breakpoint
CREATE INDEX "idx_kernel_outbox_unpublished" ON "kernel_outbox" USING btree ("published_at","claimed_until","created_at");--> statement-breakpoint
CREATE INDEX "idx_kernel_outbox_job" ON "kernel_outbox" USING btree ("job_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_media_asset_r2_key" ON "media_asset" USING btree ("r2_key");--> statement-breakpoint
CREATE INDEX "idx_media_asset_owner" ON "media_asset" USING btree ("owner_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_media_asset_job" ON "media_asset" USING btree ("job_id");--> statement-breakpoint
CREATE INDEX "idx_model_price_pick" ON "model_price" USING btree ("canonical_model_id","effective_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_model_provider_route" ON "model_provider_route" USING btree ("canonical_model_id","provider_slug","provider_model_id");--> statement-breakpoint
CREATE INDEX "idx_model_provider_route_pick" ON "model_provider_route" USING btree ("canonical_model_id","enabled","priority");--> statement-breakpoint
CREATE INDEX "idx_validation_probe_mech" ON "validation_probe" USING btree ("mechanism","scheduled_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_webhook_inbox_event" ON "webhook_inbox" USING btree ("provider","provider_event_id");--> statement-breakpoint
CREATE INDEX "idx_webhook_inbox_job" ON "webhook_inbox" USING btree ("job_id");
