INSERT INTO canonical_model (id, family, display_name, media_type, capabilities, status) VALUES
  ('wan-ref2v', 'wan', 'Wan 2.7', 'video', '{"ref2v":true}', 'live')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_price (id, canonical_model_id, credits, unit, unit_cost_usd_est, effective_at) VALUES
  ('pv-vtool-wan-ref2v', 'wan-ref2v', 18, 'job', 0.45, to_timestamp(1786838400))
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_provider_route
  (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled, constraints)
VALUES
  ('fal-vtool:fal-ai/wan/v2.7/reference-to-video', 'wan-ref2v', 'fal', 'fal-ai/wan/v2.7/reference-to-video', 55, true, '["ref2v"]')
ON CONFLICT DO NOTHING;
