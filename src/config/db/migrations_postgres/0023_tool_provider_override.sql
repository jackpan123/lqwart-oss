CREATE TABLE "tool_provider_override" (
	"id" text PRIMARY KEY NOT NULL,
	"tool_slug" text NOT NULL,
	"canonical_model_id" text NOT NULL REFERENCES "canonical_model" ("id") ON DELETE cascade,
	"provider_slug" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_tool_provider_override" ON "tool_provider_override" ("tool_slug","canonical_model_id");
--> statement-breakpoint
CREATE INDEX "idx_tool_provider_override_model" ON "tool_provider_override" ("canonical_model_id");
