CREATE TABLE IF NOT EXISTS "media_asset_meta" (
  "asset_id" text PRIMARY KEY NOT NULL,
  "source" text DEFAULT 'kernel' NOT NULL,
  "batch" text,
  "source_ref" text,
  "thumb_r2_key" text,
  "kind" text,
  "title" text,
  "prompt" text,
  "model_slug" text,
  "tool_slug" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "ck_media_asset_meta_source"
    CHECK ("source" IN ('kernel', 'library-mirror'))
);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "media_asset_meta"
    ADD CONSTRAINT "media_asset_meta_asset_id_media_asset_id_fk"
    FOREIGN KEY ("asset_id") REFERENCES "media_asset"("id")
    ON DELETE cascade ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_media_asset_meta_source"
  ON "media_asset_meta" ("source", "batch");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "media_asset_favorite" (
  "user_id" text NOT NULL,
  "asset_id" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "media_asset_favorite_user_id_asset_id_pk"
    PRIMARY KEY ("user_id", "asset_id")
);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "media_asset_favorite"
    ADD CONSTRAINT "media_asset_favorite_asset_id_media_asset_id_fk"
    FOREIGN KEY ("asset_id") REFERENCES "media_asset"("id")
    ON DELETE cascade ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_media_asset_favorite_user"
  ON "media_asset_favorite" ("user_id", "created_at");
