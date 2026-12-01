CREATE TABLE "user_ui_setting" (
	"user_id" text PRIMARY KEY NOT NULL,
	"pinned_tools" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
