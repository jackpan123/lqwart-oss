INSERT INTO canonical_model (id, family, display_name, media_type, capabilities, status) VALUES
  ('topaz-upscale',   'topaz',   'Topaz',   'image', '{"i2i":true,"upscale":true,"ref_images_max":1}', 'live'),
  ('house-upscale', 'house', 'LQW Art', 'image', '{"i2i":true,"upscale":true,"ref_images_max":1}', 'live')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_provider_route (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled, constraints) VALUES
  ('fal-i2i:fal-ai/topaz/upscale/image', 'topaz-upscale',   'fal', 'fal-ai/topaz/upscale/image', 55, true, '["i2i"]'),
  ('fal-i2i:fal-ai/clarity-upscaler',    'house-upscale', 'fal', 'fal-ai/clarity-upscaler',    55, true, '["i2i"]')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_price (id, canonical_model_id, credits, unit, unit_cost_usd_est, effective_at) VALUES
  ('pv0-topaz-upscale',   'topaz-upscale',   2, 'job', 0.05, to_timestamp(1786060800000 / 1000.0)),
  ('pv0-house-upscale', 'house-upscale', 1, 'job', 0.02, to_timestamp(1786060800000 / 1000.0))
ON CONFLICT DO NOTHING;
