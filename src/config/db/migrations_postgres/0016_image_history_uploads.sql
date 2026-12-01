CREATE TABLE "asset_upload" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"r2_key" text NOT NULL,
	"url" text NOT NULL,
	"content_type" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_asset_upload_user_key" ON "asset_upload" ("user_id","r2_key");--> statement-breakpoint
CREATE INDEX "idx_asset_upload_user" ON "asset_upload" ("user_id","created_at");
