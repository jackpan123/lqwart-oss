INSERT INTO canonical_model (id, family, display_name, media_type, capabilities, status) VALUES
  ('kling-avatar-pro', 'kling-video', 'Kling Avatar Pro', 'video', '{"lipsync":true}', 'live')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_price (id, canonical_model_id, credits, unit, unit_cost_usd_est, effective_at) VALUES
  ('pv71-kling-avatar-pro',     'kling-avatar-pro',     1362, 'job',    0.92,  to_timestamp(1788220800)),
  ('pv71-kling-v3-motion',      'kling-v3-motion',       195, 'second', 0.126, to_timestamp(1788220800)),
  ('pv71-kling-v3-motion-pro',  'kling-v3-motion-pro',   248, 'second', 0.168, to_timestamp(1788220800)),
  ('pv71-kling-2-6-motion',     'kling-2-6-motion',      107, 'second', 0.07,  to_timestamp(1788220800)),
  ('pv71-kling-2-6-motion-pro', 'kling-2-6-motion-pro',  177, 'second', 0.112, to_timestamp(1788220800)),
  ('pv71-wan-motion',           'wan-motion',             89, 'second', 0.06,  to_timestamp(1788220800))
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_provider_route
  (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled, constraints)
VALUES
  ('fal-lipsync71:fal-ai/kling-video/ai-avatar/v2/pro', 'kling-avatar-pro', 'fal', 'fal-ai/kling-video/ai-avatar/v2/pro', 55, true, '["lipsync"]')
ON CONFLICT DO NOTHING;
