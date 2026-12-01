UPDATE canonical_model
SET capabilities = '{"t2i":true,"i2i":true}'
WHERE id = 'z-image-turbo';
--> statement-breakpoint
INSERT INTO model_provider_route
  (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled, constraints)
VALUES
  ('fal-i2i:fal-ai/z-image/turbo/image-to-image', 'z-image-turbo', 'fal', 'fal-ai/z-image/turbo/image-to-image', 55, true, '["i2i"]')
ON CONFLICT (id) DO UPDATE SET
  canonical_model_id = excluded.canonical_model_id,
  provider_slug = excluded.provider_slug,
  provider_model_id = excluded.provider_model_id,
  priority = excluded.priority,
  enabled = excluded.enabled,
  constraints = excluded.constraints;
