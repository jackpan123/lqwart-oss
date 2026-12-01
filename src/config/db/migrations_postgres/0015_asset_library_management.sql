CREATE TABLE IF NOT EXISTS "media_asset_hidden" (
  "user_id" text NOT NULL,
  "asset_id" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "media_asset_hidden_user_id_asset_id_pk"
    PRIMARY KEY ("user_id", "asset_id")
);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "media_asset_hidden"
    ADD CONSTRAINT "media_asset_hidden_asset_id_media_asset_id_fk"
    FOREIGN KEY ("asset_id") REFERENCES "media_asset"("id")
    ON DELETE cascade ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "asset_label" (
  "id" text PRIMARY KEY NOT NULL,
  "user_id" text NOT NULL,
  "name" text NOT NULL,
  "name_key" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "ck_asset_label_name"
    CHECK (length(trim("name")) BETWEEN 1 AND 100)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_asset_label_user_name"
  ON "asset_label" ("user_id", "name_key");
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "uq_asset_label_id_user"
  ON "asset_label" ("id", "user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_asset_label_user"
  ON "asset_label" ("user_id", "created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "asset_label_link" (
  "user_id" text NOT NULL,
  "asset_id" text NOT NULL,
  "label_id" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "asset_label_link_user_id_asset_id_label_id_pk"
    PRIMARY KEY ("user_id", "asset_id", "label_id")
);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "asset_label_link"
    ADD CONSTRAINT "asset_label_link_asset_id_media_asset_id_fk"
    FOREIGN KEY ("asset_id") REFERENCES "media_asset"("id")
    ON DELETE cascade ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_asset_label_link_label"
  ON "asset_label_link" ("label_id", "asset_id");
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "asset_label_link"
    ADD CONSTRAINT "asset_label_link_label_id_user_id_asset_label_id_user_id_fk"
    FOREIGN KEY ("label_id", "user_id") REFERENCES "asset_label"("id", "user_id")
    ON DELETE cascade ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "asset_folder" (
  "id" text PRIMARY KEY NOT NULL,
  "user_id" text NOT NULL,
  "name" text NOT NULL,
  "name_key" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "ck_asset_folder_name"
    CHECK (length(trim("name")) BETWEEN 1 AND 100)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_asset_folder_user_name"
  ON "asset_folder" ("user_id", "name_key");
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "uq_asset_folder_id_user"
  ON "asset_folder" ("id", "user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_asset_folder_user"
  ON "asset_folder" ("user_id", "created_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "asset_folder_item" (
  "user_id" text NOT NULL,
  "asset_id" text NOT NULL,
  "folder_id" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "asset_folder_item_user_id_asset_id_pk"
    PRIMARY KEY ("user_id", "asset_id")
);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "asset_folder_item"
    ADD CONSTRAINT "asset_folder_item_asset_id_media_asset_id_fk"
    FOREIGN KEY ("asset_id") REFERENCES "media_asset"("id")
    ON DELETE cascade ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_asset_folder_item_folder"
  ON "asset_folder_item" ("folder_id", "asset_id");
--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "asset_folder_item"
    ADD CONSTRAINT "asset_folder_item_folder_id_user_id_asset_folder_id_user_id_fk"
    FOREIGN KEY ("folder_id", "user_id") REFERENCES "asset_folder"("id", "user_id")
    ON DELETE cascade ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint

ALTER TABLE "media_asset_meta" ADD COLUMN IF NOT EXISTS "input_refs" text;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_media_asset_meta_tool"
  ON "media_asset_meta" ("tool_slug", "asset_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_media_asset_meta_model"
  ON "media_asset_meta" ("model_slug", "asset_id");
