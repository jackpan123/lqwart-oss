INSERT INTO canonical_model (id, family, display_name, media_type, capabilities, status) VALUES
  ('world-shot-seedream-cast', 'seedream', 'World Shot (Seedream, cast tier)', 'image', '{"shot_cast":true}', 'live')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_price (id, canonical_model_id, credits, unit, unit_cost_usd_est, effective_at) VALUES
  ('pw70-world-shot-cast', 'world-shot-seedream-cast', 1062, 'job', 0.05, to_timestamp(1787356800))
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_provider_route
  (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled, constraints)
VALUES
  ('fal-world-cast:bytedance/seedream/v5/pro/edit', 'world-shot-seedream-cast', 'fal', 'bytedance/seedream/v5/pro/edit', 55, true, '["shot_cast"]')
ON CONFLICT DO NOTHING;
