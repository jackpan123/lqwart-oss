INSERT INTO canonical_model (id, family, display_name, media_type, capabilities, status) VALUES
  ('qwen-image-edit-2511', 'qwen-image', 'Qwen Image Edit 2511', 'image', '{"i2i":true}', 'live')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_provider_route (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled) VALUES
  ('fal:qwen-image-edit-2511', 'qwen-image-edit-2511', 'fal', 'fal-ai/qwen-image-edit-2511', 50, true)
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_provider_route (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled) VALUES
  ('modal:qwen-image-edit', 'qwen-image-edit-2511', 'modal', 'qwen-image-edit', 100, true)
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_price (id, canonical_model_id, credits, unit, unit_cost_usd_est, effective_at) VALUES
  ('pv0-qwen-image-edit-2511', 'qwen-image-edit-2511', 4, 'job', 0.015, to_timestamp(1786320000000 / 1000.0))
ON CONFLICT DO NOTHING;
--> statement-breakpoint

UPDATE model_provider_route SET enabled = false, updated_at = now() WHERE id = 'modal:sdxl-t2i';
