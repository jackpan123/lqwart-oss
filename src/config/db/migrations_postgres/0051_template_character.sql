ALTER TABLE template DROP CONSTRAINT IF EXISTS ck_template_resource_type;
--> statement-breakpoint
ALTER TABLE template ADD CONSTRAINT ck_template_resource_type
  CHECK (resource_type IN ('image', 'video', 'world', 'character'));
