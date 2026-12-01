INSERT INTO canonical_model (id, family, display_name, media_type, capabilities, status) VALUES
  ('stub-pixel', 'stub', 'Validation Stub Image', 'image', '{"t2i":true,"validation_only":true}', 'live'),
  ('stub-clip',  'stub', 'Validation Stub Video', 'video', '{"t2v":true,"validation_only":true}', 'live')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_provider_route (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled) VALUES
  ('stub:pixel', 'stub-pixel', 'stub', 'stub/pixel', 50, true),
  ('stub:clip',  'stub-clip',  'stub', 'stub/clip',  50, true)
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_price (id, canonical_model_id, credits, unit, unit_cost_usd_est, effective_at) VALUES
  ('pv0-stub-pixel', 'stub-pixel', 1, 'job', 0, to_timestamp(1753228800000 / 1000.0)),
  ('pv0-stub-clip',  'stub-clip',  1, 'job', 0, to_timestamp(1753228800000 / 1000.0))
ON CONFLICT DO NOTHING;
