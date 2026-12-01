UPDATE canonical_model
  SET capabilities = '{"t2i":true,"i2i":true,"ref_images_max":8}'
  WHERE id IN ('flux-2-pro', 'flux-2-max', 'flux-2-flex');
--> statement-breakpoint
INSERT INTO model_provider_route (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled, constraints) VALUES
  ('fal-i2i:fal-ai/flux-2-pro/edit',  'flux-2-pro',  'fal', 'fal-ai/flux-2-pro/edit',  55, true, '["i2i"]'),
  ('fal-i2i:fal-ai/flux-2-max/edit',  'flux-2-max',  'fal', 'fal-ai/flux-2-max/edit',  55, true, '["i2i"]'),
  ('fal-i2i:fal-ai/flux-2-flex/edit', 'flux-2-flex', 'fal', 'fal-ai/flux-2-flex/edit', 55, true, '["i2i"]')
ON CONFLICT DO NOTHING;
