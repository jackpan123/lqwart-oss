INSERT INTO canonical_model (id, family, display_name, media_type, capabilities, status) VALUES
  ('creatify-aurora',     'creatify',    'Creatify Aurora',          'video', '{"lipsync":true}', 'live'),
  ('creatify-aurora-pro', 'creatify',    'Creatify Aurora Pro',      'video', '{"lipsync":true}', 'live'),
  ('kling-avatar',        'kling-video', 'Kling Avatar',             'video', '{"lipsync":true}', 'live'),
  ('kling-lipsync-v1',    'kling-video', 'Kling Lipsync V1',         'video', '{"lipsync":true}', 'live'),
  ('omnihuman-1.5',       'omnihuman',   'Byte Plus Omni Human 1.5', 'video', '{"lipsync":true}', 'live')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_price (id, canonical_model_id, credits, unit, unit_cost_usd_est, effective_at) VALUES
  ('pv48-creatify-aurora',     'creatify-aurora',      47, 'job', 0.56, to_timestamp(1787011200)),
  ('pv48-creatify-aurora-pro', 'creatify-aurora-pro',  94, 'job', 1.12, to_timestamp(1787011200)),
  ('pv48-kling-avatar',        'kling-avatar',         38, 'job', 0.45, to_timestamp(1787011200)),
  ('pv48-kling-lipsync-v1',    'kling-lipsync-v1',      3, 'job', 0.03, to_timestamp(1787011200)),
  ('pv48-omnihuman-1.5',       'omnihuman-1.5',       107, 'job', 1.28, to_timestamp(1787011200))
ON CONFLICT DO NOTHING;
--> statement-breakpoint

INSERT INTO model_provider_route
  (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled, constraints)
VALUES
  ('fal-lipsync48:fal-ai/creatify/aurora',                     'creatify-aurora',     'fal', 'fal-ai/creatify/aurora',                     55, true, '["lipsync"]'),
  ('fal-lipsync48:fal-ai/creatify/aurora:pro',                 'creatify-aurora-pro', 'fal', 'fal-ai/creatify/aurora',                     55, true, '["lipsync"]'),
  ('fal-lipsync48:fal-ai/kling-video/ai-avatar/v2/standard',   'kling-avatar',        'fal', 'fal-ai/kling-video/ai-avatar/v2/standard',   55, true, '["lipsync"]'),
  ('fal-lipsync48:fal-ai/kling-video/lipsync/audio-to-video',  'kling-lipsync-v1',    'fal', 'fal-ai/kling-video/lipsync/audio-to-video',  55, true, '["lipsync"]'),
  ('fal-lipsync48:fal-ai/bytedance/omnihuman/v1.5',            'omnihuman-1.5',       'fal', 'fal-ai/bytedance/omnihuman/v1.5',            55, true, '["lipsync"]')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
UPDATE canonical_model SET display_name = 'Lqwart Lip Sync' WHERE id = 'sync-lipsync-v3';
