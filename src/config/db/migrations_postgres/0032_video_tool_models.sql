INSERT INTO canonical_model (id, family, display_name, media_type, capabilities, status) VALUES
  ('kling-o1-edit',     'kling-video', 'Kling O1 Edit',        'video', '{"edit":true}',    'live'),
  ('lightx-relight',    'lightx',      'LightX Relight',       'video', '{"relight":true}', 'live'),
  ('void-inpaint',      'void',        'Void Video Inpainting','video', '{"inpaint":true}', 'live'),
  ('wan-motion',        'wan',         'Wan Motion',           'video', '{"motion":true}',  'live'),
  ('sync-lipsync-v3',   'sync',        'Sync Lipsync 3',       'video', '{"lipsync":true}', 'live'),
  ('flashvsr-upscale',  'flashvsr',    'FlashVSR',             'video', '{"upscale":true}', 'live'),
  ('dreamactor-v2',     'dreamactor',  'DreamActor V2',        'video', '{"actor":true}',   'live'),
  ('grok-extend-video', 'grok-video',  'Grok Imagine Extend',  'video', '{"extend":true}',  'live'),
  ('mirelo-sfx',        'mirelo',      'Mirelo SFX',           'video', '{"sfx":true}',     'live'),
  ('lucy-restyle',      'lucy',        'Lucy Restyle',         'video', '{"restyle":true}', 'live')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_price (id, canonical_model_id, credits, unit, unit_cost_usd_est, effective_at) VALUES
  ('pv-vtool-kling-o1-edit',     'kling-o1-edit',     25, 'job', 0.50, to_timestamp(1786838400)),
  ('pv-vtool-lightx-relight',    'lightx-relight',    35, 'job', 0.80, to_timestamp(1786838400)),
  ('pv-vtool-void-inpaint',      'void-inpaint',       5, 'job', 0.10, to_timestamp(1786838400)),
  ('pv-vtool-wan-motion',        'wan-motion',        22, 'job', 0.48, to_timestamp(1786838400)),
  ('pv-vtool-sync-lipsync-v3',   'sync-lipsync-v3',   20, 'job', 0.40, to_timestamp(1786838400)),
  ('pv-vtool-flashvsr-upscale',  'flashvsr-upscale',   8, 'job', 0.13, to_timestamp(1786838400)),
  ('pv-vtool-dreamactor-v2',     'dreamactor-v2',     25, 'job', 0.50, to_timestamp(1786838400)),
  ('pv-vtool-grok-extend-video', 'grok-extend-video', 22, 'job', 0.48, to_timestamp(1786838400)),
  ('pv-vtool-mirelo-sfx',        'mirelo-sfx',        10, 'job', 0.20, to_timestamp(1786838400)),
  ('pv-vtool-lucy-restyle',      'lucy-restyle',      20, 'job', 0.40, to_timestamp(1786838400))
ON CONFLICT DO NOTHING;
--> statement-breakpoint

INSERT INTO model_provider_route
  (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled, constraints)
VALUES
  ('fal-vtool:fal-ai/kling-video/o1/video-to-video/edit', 'kling-o1-edit',     'fal', 'fal-ai/kling-video/o1/video-to-video/edit', 55, true, '["edit"]'),
  ('fal-vtool:fal-ai/lightx/relight',                     'lightx-relight',    'fal', 'fal-ai/lightx/relight',                     55, true, '["relight"]'),
  ('fal-vtool:fal-ai/void-video-inpainting',              'void-inpaint',      'fal', 'fal-ai/void-video-inpainting',              55, true, '["inpaint"]'),
  ('fal-vtool:fal-ai/wan-motion',                         'wan-motion',        'fal', 'fal-ai/wan-motion',                         55, true, '["motion"]'),
  ('fal-vtool:fal-ai/sync-lipsync/v3',                    'sync-lipsync-v3',   'fal', 'fal-ai/sync-lipsync/v3',                    55, true, '["lipsync"]'),
  ('fal-vtool:fal-ai/flashvsr/upscale/video',             'flashvsr-upscale',  'fal', 'fal-ai/flashvsr/upscale/video',             55, true, '["upscale"]'),
  ('fal-vtool:fal-ai/bytedance/dreamactor/v2',            'dreamactor-v2',     'fal', 'fal-ai/bytedance/dreamactor/v2',            55, true, '["actor"]'),
  ('fal-vtool:xai/grok-imagine-video/extend-video',       'grok-extend-video', 'fal', 'xai/grok-imagine-video/extend-video',       55, true, '["extend"]'),
  ('fal-vtool:mirelo-ai/sfx1.6/video-to-video',           'mirelo-sfx',        'fal', 'mirelo-ai/sfx1.6/video-to-video',           55, true, '["sfx"]'),
  ('fal-vtool:decart/lucy-restyle',                       'lucy-restyle',      'fal', 'decart/lucy-restyle',                       55, true, '["restyle"]')
ON CONFLICT DO NOTHING;
