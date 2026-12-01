INSERT INTO canonical_model (id, family, display_name, media_type, capabilities, status) VALUES
  ('wan-vace', 'wan', 'Wan VACE', 'video', '{"vfx":true}', 'live')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_price (id, canonical_model_id, credits, unit, unit_cost_usd_est, effective_at) VALUES
  ('pv-vtool-wan-vace', 'wan-vace', 20, 'job', 0.50, to_timestamp(1786838400))
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_provider_route
  (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled, constraints)
VALUES
  ('fal-vtool:fal-ai/wan-vace-14b', 'wan-vace', 'fal', 'fal-ai/wan-vace-14b', 55, true, '["vfx"]')
ON CONFLICT DO NOTHING;
