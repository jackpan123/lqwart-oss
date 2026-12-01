INSERT INTO canonical_model (id, family, display_name, media_type, capabilities, status) VALUES
  ('sdxl-1.0', 'sdxl', 'SDXL 1.0 (Modal PoC)', 'image', '{"t2i":true,"validation_only":true}', 'live')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_provider_route (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled) VALUES
  ('modal:sdxl-t2i', 'sdxl-1.0', 'modal', 'sdxl-t2i', 50, true)
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_price (id, canonical_model_id, credits, unit, unit_cost_usd_est, effective_at) VALUES
  ('pv0-sdxl-1.0', 'sdxl-1.0', 5, 'job', 0.013, to_timestamp(1786060800000 / 1000.0))
ON CONFLICT DO NOTHING;
