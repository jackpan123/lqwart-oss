INSERT INTO canonical_model (id, family, display_name, media_type, capabilities, status) VALUES
  ('wan-3.0',       'wan', 'Wan 3.0',       'video', '{"t2v":true,"i2v":true,"audio":true}', 'live'),
  ('wan-3.0-prime', 'wan', 'Wan 3.0 Prime', 'video', '{"t2v":true,"i2v":true,"audio":true}', 'live')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_price (id, canonical_model_id, credits, unit, unit_cost_usd_est, effective_at) VALUES
  ('pv54-wan-3.0',       'wan-3.0',        89, 'second', 0.05,  to_timestamp(1787616000)),
  ('pv54-wan-3.0-prime', 'wan-3.0-prime', 107, 'second', 0.068, to_timestamp(1787616000))
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_provider_route
  (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled, constraints)
VALUES
  ('fal-i2v54:alibaba/wan-3.0/image-to-video',       'wan-3.0',       'fal', 'alibaba/wan-3.0/image-to-video',       55, true, '["i2v"]'),
  ('fal-i2v54:alibaba/wan-3.0-prime/image-to-video', 'wan-3.0-prime', 'fal', 'alibaba/wan-3.0-prime/image-to-video', 55, true, '["i2v"]')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_provider_route
  (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled, constraints)
VALUES
  ('fal-t2v54:alibaba/wan-3.0/text-to-video',       'wan-3.0',       'fal', 'alibaba/wan-3.0/text-to-video',       50, true, '["t2v"]'),
  ('fal-t2v54:alibaba/wan-3.0-prime/text-to-video', 'wan-3.0-prime', 'fal', 'alibaba/wan-3.0-prime/text-to-video', 50, true, '["t2v"]')
ON CONFLICT DO NOTHING;
