CREATE TABLE "director_personal_preset" (
  "id" text PRIMARY KEY,
  "user_id" text NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  "kind" text NOT NULL CONSTRAINT "ck_director_personal_preset_kind" CHECK ("kind" IN ('skill', 'template')),
  "title" text NOT NULL,
  "description" text NOT NULL DEFAULT '',
  "content" text NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  "deleted_at" timestamptz
);
--> statement-breakpoint
CREATE INDEX "idx_director_personal_preset_owner" ON "director_personal_preset" ("user_id", "kind");
