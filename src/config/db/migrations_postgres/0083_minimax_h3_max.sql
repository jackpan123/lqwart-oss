INSERT INTO canonical_model (id, family, display_name, media_type, capabilities, status) VALUES
  ('minimax-h3-max',       'minimax', 'MiniMax H3 Max',       'video', '{"t2v":true,"i2v":true,"audio":true}', 'live'),
  ('minimax-h3-max-turbo', 'minimax', 'MiniMax H3 Max Turbo', 'video', '{"t2v":true,"i2v":true,"audio":true}', 'live')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_price (id, canonical_model_id, credits, unit, unit_cost_usd_est, variant, effective_at) VALUES
  ('pv83-minimax-h3-max',            'minimax-h3-max',       124, 'second', 0.08,  NULL,   to_timestamp(1788825600)),
  ('pv83-minimax-h3-max-480p',       'minimax-h3-max',        89, 'second', 0.05,  '480p', to_timestamp(1788825600)),
  ('pv83-minimax-h3-max-768p',       'minimax-h3-max',       124, 'second', 0.08,  '768p', to_timestamp(1788825600)),
  ('pv83-minimax-h3-max-turbo',      'minimax-h3-max-turbo',  71, 'second', 0.04,  NULL,   to_timestamp(1788825600)),
  ('pv83-minimax-h3-max-turbo-480p', 'minimax-h3-max-turbo',  54, 'second', 0.025, '480p', to_timestamp(1788825600)),
  ('pv83-minimax-h3-max-turbo-768p', 'minimax-h3-max-turbo',  71, 'second', 0.04,  '768p', to_timestamp(1788825600))
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_provider_route
  (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled, constraints)
VALUES
  ('fal-i2v83:minimax/h3-max/image-to-video',       'minimax-h3-max',       'fal', 'minimax/h3-max/image-to-video',       55, true, '["i2v"]'),
  ('fal-t2v83:minimax/h3-max/text-to-video',        'minimax-h3-max',       'fal', 'minimax/h3-max/text-to-video',        50, true, '["t2v"]'),
  ('fal-i2v83:minimax/h3-max-turbo/image-to-video', 'minimax-h3-max-turbo', 'fal', 'minimax/h3-max-turbo/image-to-video', 55, true, '["i2v"]'),
  ('fal-t2v83:minimax/h3-max-turbo/text-to-video',  'minimax-h3-max-turbo', 'fal', 'minimax/h3-max-turbo/text-to-video',  50, true, '["t2v"]')
ON CONFLICT DO NOTHING;
