INSERT INTO canonical_model (id, family, display_name, media_type, capabilities, status) VALUES
  ('heygen-translate', 'heygen', 'HeyGen Translate', 'video', '{"dub":true}', 'live')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_price (id, canonical_model_id, credits, unit, unit_cost_usd_est, effective_at) VALUES
  ('pv99-heygen-translate', 'heygen-translate', 89, 'second', 0.05, to_timestamp(1790208000))
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_provider_route
  (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled, constraints)
VALUES
  ('fal-dub99:fal-ai/heygen/v2/translate/speed', 'heygen-translate', 'fal', 'fal-ai/heygen/v2/translate/speed', 50, true, '["dub"]')
ON CONFLICT DO NOTHING;
