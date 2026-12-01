CREATE TABLE IF NOT EXISTS template (
  id text PRIMARY KEY,
  resource_type text NOT NULL,
  tool text NOT NULL,
  name text NOT NULL DEFAULT '',
  prompt text NOT NULL DEFAULT '',
  form_id text,
  origin_input jsonb,
  content jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'live',
  sort_order integer NOT NULL DEFAULT 0,
  source text NOT NULL DEFAULT 'builtin',
  source_url text,
  synced_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ck_template_resource_type CHECK (resource_type IN ('image', 'video', 'world')),
  CONSTRAINT ck_template_status CHECK (status IN ('live', 'hidden')),
  CONSTRAINT ck_template_source CHECK (source IN ('builtin', 'manual'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_template_list ON template (resource_type, status, sort_order DESC, id DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_template_tool ON template (tool);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS template_tool_intro (
  tool text PRIMARY KEY,
  title text NOT NULL,
  description text NOT NULL DEFAULT '',
  preview_video_r2_key text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
