INSERT INTO canonical_model (id, family, display_name, media_type, capabilities, status) VALUES
  ('grok-imagine-image-2', 'grok', 'Grok Imagine Image 2.0', 'image', '{"t2i":true,"i2i":true,"ref_images_max":3}', 'live')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_price (id, canonical_model_id, credits, unit, unit_cost_usd_est, effective_at) VALUES
  ('pv68-grok-imagine-image-2', 'grok-imagine-image-2', 89, 'job', 0.06, to_timestamp(1788220800))
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_provider_route
  (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled, constraints)
VALUES
  ('fal-t2i68:xai/grok-imagine-image/v2.0/text-to-image', 'grok-imagine-image-2', 'fal', 'xai/grok-imagine-image/v2.0/text-to-image', 50, true, '["t2i"]')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_provider_route
  (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled, constraints)
VALUES
  ('fal-i2i68:xai/grok-imagine-image/v2.0/edit', 'grok-imagine-image-2', 'fal', 'xai/grok-imagine-image/v2.0/edit', 55, true, '["i2i"]')
ON CONFLICT DO NOTHING;
