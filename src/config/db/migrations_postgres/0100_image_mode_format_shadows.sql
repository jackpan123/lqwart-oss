INSERT INTO canonical_model (id, family, display_name, media_type, capabilities, status) VALUES
  ('recraft-v4-vector',     'recraft',   'Recraft V4 Vector',     'image', '{"t2i":true}',                               'live'),
  ('recraft-v4-pro',        'recraft',   'Recraft V4 Pro',        'image', '{"t2i":true}',                               'live'),
  ('recraft-v4-pro-vector', 'recraft',   'Recraft V4 Pro Vector', 'image', '{"t2i":true}',                               'live'),
  ('wan-2.7-image-pro',     'wan-image', 'Wan 2.7 Pro',           'image', '{"t2i":true,"i2i":true,"ref_images_max":9}', 'live')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_price (id, canonical_model_id, credits, unit, unit_cost_usd_est, effective_at) VALUES
  ('pv100-recraft-v4-vector',     'recraft-v4-vector',     124, 'job', 0.08,  to_timestamp(1790208000)),
  ('pv100-recraft-v4-pro',        'recraft-v4-pro',        372, 'job', 0.25,  to_timestamp(1790208000)),
  ('pv100-recraft-v4-pro-vector', 'recraft-v4-pro-vector', 442, 'job', 0.30,  to_timestamp(1790208000)),
  ('pv100-wan-2.7-image-pro',     'wan-2.7-image-pro',     124, 'job', 0.075, to_timestamp(1790208000))
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_provider_route
  (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled, constraints)
VALUES
  ('fal-t2i100:fal-ai/recraft/v4/text-to-vector',     'recraft-v4-vector',     'fal', 'fal-ai/recraft/v4/text-to-vector',     50, true, '["t2i"]'),
  ('fal-t2i100:fal-ai/recraft/v4/pro/text-to-image',  'recraft-v4-pro',        'fal', 'fal-ai/recraft/v4/pro/text-to-image',  50, true, '["t2i"]'),
  ('fal-t2i100:fal-ai/recraft/v4/pro/text-to-vector', 'recraft-v4-pro-vector', 'fal', 'fal-ai/recraft/v4/pro/text-to-vector', 50, true, '["t2i"]'),
  ('fal-t2i100:fal-ai/wan/v2.7/pro/text-to-image',    'wan-2.7-image-pro',     'fal', 'fal-ai/wan/v2.7/pro/text-to-image',    50, true, '["t2i"]')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_provider_route
  (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled, constraints)
VALUES
  ('fal-i2i100:fal-ai/wan/v2.7/pro/edit', 'wan-2.7-image-pro', 'fal', 'fal-ai/wan/v2.7/pro/edit', 55, true, '["i2i"]')
ON CONFLICT DO NOTHING;
