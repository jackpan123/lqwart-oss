INSERT INTO canonical_model (id, family, display_name, media_type, capabilities, status) VALUES
  ('gemini-omni-flash-edit', 'gemini',      'Gemini Omni Flash', 'video', '{"edit":true}', 'live'),
  ('wan-2.7-edit',           'wan',         'Wan 2.7',           'video', '{"edit":true}', 'live'),
  ('happyhorse-edit',        'happyhorse',  'HappyHorse',        'video', '{"edit":true}', 'live'),
  ('grok-imagine-edit',      'grok-video',  'Grok Imagine',      'video', '{"edit":true}', 'live'),
  ('kling-3-omni-edit',      'kling-video', 'Kling 3.0 Omni',    'video', '{"edit":true}', 'live')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_price (id, canonical_model_id, credits, unit, unit_cost_usd_est, variant, effective_at) VALUES
  ('pv91-gemini-omni-flash-edit-720p',  'gemini-omni-flash-edit', 160, 'second', 0.10,  '720p',  to_timestamp(1788912000)),
  ('pv91-wan-2.7-edit-720p',            'wan-2.7-edit',           160, 'second', 0.10,  '720p',  to_timestamp(1788912000)),
  ('pv91-wan-2.7-edit-1080p',           'wan-2.7-edit',           230, 'second', 0.15,  '1080p', to_timestamp(1788912000)),
  ('pv91-happyhorse-edit-720p',         'happyhorse-edit',        425, 'second', 0.28,  '720p',  to_timestamp(1788912000)),
  ('pv91-happyhorse-edit-1080p',        'happyhorse-edit',        831, 'second', 0.56,  '1080p', to_timestamp(1788912000)),
  ('pv91-grok-imagine-edit-480p',       'grok-imagine-edit',       89, 'second', 0.06,  '480p',  to_timestamp(1788912000)),
  ('pv91-kling-3-omni-edit-720p',       'kling-3-omni-edit',      195, 'second', 0.126, '720p',  to_timestamp(1788912000))
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_provider_route
  (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled, constraints)
VALUES
  ('fal-ev91:google/gemini-omni-flash/v1.1/edit',               'gemini-omni-flash-edit', 'fal', 'google/gemini-omni-flash/v1.1/edit',               55, true, '["edit"]'),
  ('fal-ev91:fal-ai/wan/v2.7/edit-video',                        'wan-2.7-edit',           'fal', 'fal-ai/wan/v2.7/edit-video',                        55, true, '["edit"]'),
  ('fal-ev91:alibaba/happy-horse/video-edit',                    'happyhorse-edit',        'fal', 'alibaba/happy-horse/video-edit',                    55, true, '["edit"]'),
  ('fal-ev91:xai/grok-imagine-video/edit-video',                 'grok-imagine-edit',      'fal', 'xai/grok-imagine-video/edit-video',                 55, true, '["edit"]'),
  ('fal-ev91:fal-ai/kling-video/o3/standard/video-to-video/edit','kling-3-omni-edit',      'fal', 'fal-ai/kling-video/o3/standard/video-to-video/edit',55, true, '["edit"]')
ON CONFLICT DO NOTHING;
