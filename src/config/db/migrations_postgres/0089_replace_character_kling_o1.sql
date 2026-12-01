INSERT INTO canonical_model (id, family, display_name, media_type, capabilities, status) VALUES
  ('kling-o1-replace', 'kling-video', 'Kling O1 Replace Character', 'video', '{"actor":true}', 'live')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_price (id, canonical_model_id, credits, unit, unit_cost_usd_est, effective_at) VALUES
  ('pv89-kling-o1-replace', 'kling-o1-replace', 248, 'second', 0.168, to_timestamp(1788912000))
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_provider_route
  (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled, constraints)
VALUES
  ('fal-rc89:fal-ai/kling-video/o1/video-to-video/edit', 'kling-o1-replace', 'fal', 'fal-ai/kling-video/o1/video-to-video/edit', 55, true, '["actor"]')
ON CONFLICT DO NOTHING;
