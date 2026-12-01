INSERT INTO canonical_model (id, family, display_name, media_type, capabilities, status) VALUES
  ('seedance-2.0-fast', 'seedance', 'Seedance 2.0 Fast', 'video', '{"t2v":true,"i2v":true,"audio":true}', 'live')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_price (id, canonical_model_id, credits, unit, unit_cost_usd_est, effective_at) VALUES
  ('pv64-seedance-2.0-fast', 'seedance-2.0-fast', 372, 'second', 0.2419, to_timestamp(1788134400))
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_provider_route
  (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled, constraints)
VALUES
  ('fal-i2v64:bytedance/seedance-2.0/fast/image-to-video', 'seedance-2.0-fast', 'fal', 'bytedance/seedance-2.0/fast/image-to-video', 55, true, '["i2v"]')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_provider_route
  (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled, constraints)
VALUES
  ('fal-t2v64:bytedance/seedance-2.0/fast/text-to-video', 'seedance-2.0-fast', 'fal', 'bytedance/seedance-2.0/fast/text-to-video', 50, true, '["t2v"]')
ON CONFLICT DO NOTHING;
