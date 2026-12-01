INSERT INTO canonical_model (id, family, display_name, media_type, capabilities, status) VALUES
  ('kling-v3-motion',      'kling-video', 'Kling 3.0',     'video', '{"motion":true}', 'live'),
  ('kling-v3-motion-pro',  'kling-video', 'Kling 3.0 Pro', 'video', '{"motion":true}', 'live'),
  ('kling-2-6-motion',     'kling-video', 'Kling 2.6',     'video', '{"motion":true}', 'live'),
  ('kling-2-6-motion-pro', 'kling-video', 'Kling 2.6 Pro', 'video', '{"motion":true}', 'live')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_price (id, canonical_model_id, credits, unit, unit_cost_usd_est, effective_at) VALUES
  ('pv47-kling-v3-motion',      'kling-v3-motion',       84, 'job', 1.01, to_timestamp(1787011200)),
  ('pv47-kling-v3-motion-pro',  'kling-v3-motion-pro',  112, 'job', 1.35, to_timestamp(1787011200)),
  ('pv47-kling-2-6-motion',     'kling-2-6-motion',      47, 'job', 0.56, to_timestamp(1787011200)),
  ('pv47-kling-2-6-motion-pro', 'kling-2-6-motion-pro',  75, 'job', 0.90, to_timestamp(1787011200))
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_provider_route
  (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled, constraints)
VALUES
  ('fal-motion47:fal-ai/kling-video/v3/standard/motion-control',   'kling-v3-motion',      'fal', 'fal-ai/kling-video/v3/standard/motion-control',   55, true, '["motion"]'),
  ('fal-motion47:fal-ai/kling-video/v3/pro/motion-control',        'kling-v3-motion-pro',  'fal', 'fal-ai/kling-video/v3/pro/motion-control',        55, true, '["motion"]'),
  ('fal-motion47:fal-ai/kling-video/v2.6/standard/motion-control', 'kling-2-6-motion',     'fal', 'fal-ai/kling-video/v2.6/standard/motion-control', 55, true, '["motion"]'),
  ('fal-motion47:fal-ai/kling-video/v2.6/pro/motion-control',      'kling-2-6-motion-pro', 'fal', 'fal-ai/kling-video/v2.6/pro/motion-control',      55, true, '["motion"]')
ON CONFLICT DO NOTHING;
--> statement-breakpoint

UPDATE canonical_model
  SET capabilities = '{"actor":true,"motion":true}', display_name = 'DreamActor M2.0'
  WHERE id = 'dreamactor-v2';
--> statement-breakpoint
UPDATE model_provider_route
  SET constraints = '["actor","motion"]'
  WHERE id = 'fal-vtool:fal-ai/bytedance/dreamactor/v2';
--> statement-breakpoint
UPDATE canonical_model SET display_name = 'Lqwart Motion' WHERE id = 'wan-motion';
