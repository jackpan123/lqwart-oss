INSERT INTO canonical_model (id, family, display_name, media_type, capabilities, status) VALUES
  ('wan-animate-replace', 'wan', 'Lqwart Replace Body', 'video', '{"actor":true}', 'live')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_price (id, canonical_model_id, credits, unit, unit_cost_usd_est, effective_at) VALUES
  ('pv88-wan-animate-replace', 'wan-animate-replace', 124, 'second', 0.08, to_timestamp(1788912000))
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_provider_route
  (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled, constraints)
VALUES
  ('fal-rc88:fal-ai/wan/v2.2-14b/animate/replace', 'wan-animate-replace', 'fal', 'fal-ai/wan/v2.2-14b/animate/replace', 55, true, '["actor"]')
ON CONFLICT DO NOTHING;
--> statement-breakpoint

UPDATE canonical_model
  SET capabilities = '{"motion":true}'
  WHERE id = 'dreamactor-v2';
--> statement-breakpoint
UPDATE model_provider_route
  SET constraints = '["motion"]'
  WHERE id = 'fal-vtool:fal-ai/bytedance/dreamactor/v2';
