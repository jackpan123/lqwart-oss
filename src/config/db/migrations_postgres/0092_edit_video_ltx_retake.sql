INSERT INTO canonical_model (id, family, display_name, media_type, capabilities, status) VALUES
  ('ltx-2.3-retake', 'ltx', 'LTX 2.3', 'video', '{"edit":true}', 'live')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_price (id, canonical_model_id, credits, unit, unit_cost_usd_est, effective_at) VALUES
  ('pv92-ltx-2.3-retake', 'ltx-2.3-retake', 160, 'second', 0.10, to_timestamp(1788912000))
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_provider_route
  (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled, constraints)
VALUES
  ('fal-ev92:fal-ai/ltx-2.3/retake-video', 'ltx-2.3-retake', 'fal', 'fal-ai/ltx-2.3/retake-video', 55, true, '["edit"]')
ON CONFLICT DO NOTHING;
