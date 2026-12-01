CREATE TABLE IF NOT EXISTS "asset_share" (
  "asset_id" text PRIMARY KEY NOT NULL,
  "user_id" text NOT NULL,
  "visibility" text NOT NULL DEFAULT 'off',
  "slug" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "ck_asset_share_visibility"
    CHECK ("visibility" IN ('off', 'generation', 'details'))
);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "asset_share"
    ADD CONSTRAINT "asset_share_asset_id_media_asset_id_fk"
    FOREIGN KEY ("asset_id") REFERENCES "media_asset"("id")
    ON DELETE cascade ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "uq_asset_share_slug"
  ON "asset_share" ("slug");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_asset_share_user"
  ON "asset_share" ("user_id", "updated_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "asset_ip_scan" (
  "user_id" text NOT NULL,
  "asset_id" text NOT NULL,
  "status" text NOT NULL,
  "credits_charged" integer DEFAULT 0 NOT NULL,
  "findings" text,
  "error" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "asset_ip_scan_user_id_asset_id_pk"
    PRIMARY KEY ("user_id", "asset_id"),
  CONSTRAINT "ck_asset_ip_scan_status"
    CHECK ("status" IN ('pending', 'clear', 'flagged', 'failed'))
);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "asset_ip_scan"
    ADD CONSTRAINT "asset_ip_scan_asset_id_media_asset_id_fk"
    FOREIGN KEY ("asset_id") REFERENCES "media_asset"("id")
    ON DELETE cascade ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "brand_kit" (
  "id" text PRIMARY KEY NOT NULL,
  "user_id" text NOT NULL,
  "name" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "ck_brand_kit_name"
    CHECK (length(trim("name")) BETWEEN 1 AND 100)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_brand_kit_user"
  ON "brand_kit" ("user_id", "created_at");
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "uq_brand_kit_id_user"
  ON "brand_kit" ("id", "user_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "brand_kit_item" (
  "id" text PRIMARY KEY NOT NULL,
  "kit_id" text NOT NULL,
  "user_id" text NOT NULL,
  "slot" text NOT NULL,
  "asset_id" text,
  "url" text,
  "value" text,
  "label" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "ck_brand_kit_item_slot"
    CHECK ("slot" IN ('logo', 'color', 'font', 'image'))
);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "brand_kit_item"
    ADD CONSTRAINT "brand_kit_item_kit_id_user_id_brand_kit_id_user_id_fk"
    FOREIGN KEY ("kit_id", "user_id") REFERENCES "brand_kit"("id", "user_id")
    ON DELETE cascade ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "brand_kit_item"
    ADD CONSTRAINT "brand_kit_item_asset_id_media_asset_id_fk"
    FOREIGN KEY ("asset_id") REFERENCES "media_asset"("id")
    ON DELETE cascade ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_brand_kit_item_kit"
  ON "brand_kit_item" ("kit_id", "created_at");
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "uq_brand_kit_item_kit_asset"
  ON "brand_kit_item" ("kit_id", "asset_id")
  WHERE "asset_id" IS NOT NULL;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "creative_entity" (
  "id" text PRIMARY KEY NOT NULL,
  "user_id" text NOT NULL,
  "kind" text NOT NULL,
  "name" text NOT NULL,
  "description" text,
  "thumb_url" text,
  "refs" text DEFAULT '[]' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "ck_creative_entity_kind"
    CHECK ("kind" IN ('character', 'world', 'object', 'background', 'style')),
  CONSTRAINT "ck_creative_entity_name"
    CHECK (length(trim("name")) BETWEEN 1 AND 100)
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_creative_entity_user_kind"
  ON "creative_entity" ("user_id", "kind", "created_at");
