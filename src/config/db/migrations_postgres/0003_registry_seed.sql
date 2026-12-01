INSERT INTO canonical_model (id, family, display_name, media_type, capabilities, status) VALUES
  ('gemini-3.1-flash-lite-image', 'gemini-image', 'Nano Banana 2 Lite', 'image', '{"t2i":true,"i2i":true}', 'live'),
  ('gemini-3.1-flash-image',      'gemini-image', 'Nano Banana 2',      'image', '{"t2i":true,"i2i":true}', 'live'),
  ('gemini-3-pro-image',          'gemini-image', 'Nano Banana Pro',    'image', '{"t2i":true,"i2i":true}', 'live'),
  ('gpt-image-2',                 'gpt-image',    'GPT Image 2',        'image', '{"t2i":true,"i2i":true}', 'live'),
  ('seedream-4.5',                'seedream',     'Seedream 4.5',       'image', '{"t2i":true,"i2i":true,"ref_images_max":14}', 'live'),
  ('veo-3.1-lite',                'veo',          'Veo 3.1 Lite',       'video', '{"t2v":true,"i2v":true,"audio":true}', 'live'),
  ('wan-2.7',                     'wan',          'Wan 2.7',            'video', '{"t2v":true,"i2v":true,"audio":true}', 'live'),
  ('grok-imagine-video',          'grok-video',   'Grok Imagine Video', 'video', '{"t2v":true,"i2v":true}', 'live')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_provider_route (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled) VALUES
  ('openrouter:google/gemini-3.1-flash-lite-image', 'gemini-3.1-flash-lite-image', 'openrouter', 'google/gemini-3.1-flash-lite-image', 100, true),
  ('openrouter:google/gemini-3.1-flash-image',      'gemini-3.1-flash-image',      'openrouter', 'google/gemini-3.1-flash-image',      100, true),
  ('openrouter:google/gemini-3-pro-image',          'gemini-3-pro-image',          'openrouter', 'google/gemini-3-pro-image',          100, true),
  ('openrouter:openai/gpt-image-2',                 'gpt-image-2',                 'openrouter', 'openai/gpt-image-2',                 100, true),
  ('openrouter:bytedance-seed/seedream-4.5',        'seedream-4.5',                'openrouter', 'bytedance-seed/seedream-4.5',        100, true),
  ('openrouter:google/veo-3.1-lite',                'veo-3.1-lite',                'openrouter', 'google/veo-3.1-lite',                100, true),
  ('openrouter:alibaba/wan-2.7',                    'wan-2.7',                     'openrouter', 'alibaba/wan-2.7',                    100, true),
  ('openrouter:x-ai/grok-imagine-video',            'grok-imagine-video',          'openrouter', 'x-ai/grok-imagine-video',            100, true)
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_price (id, canonical_model_id, credits, unit, unit_cost_usd_est, effective_at) VALUES
  ('pv0-gemini-3.1-flash-lite-image', 'gemini-3.1-flash-lite-image',  1, 'job', 0.035, to_timestamp(1753228800000 / 1000.0)),
  ('pv0-gemini-3.1-flash-image',      'gemini-3.1-flash-image',       2, 'job', 0.06,  to_timestamp(1753228800000 / 1000.0)),
  ('pv0-gemini-3-pro-image',          'gemini-3-pro-image',           4, 'job', 0.13,  to_timestamp(1753228800000 / 1000.0)),
  ('pv0-gpt-image-2',                 'gpt-image-2',                  4, 'job', 0.05,  to_timestamp(1753228800000 / 1000.0)),
  ('pv0-seedream-4.5',                'seedream-4.5',                 3, 'job', 0.04,  to_timestamp(1753228800000 / 1000.0)),
  ('pv0-veo-3.1-lite',                'veo-3.1-lite',                10, 'job', 0.12,  to_timestamp(1753228800000 / 1000.0)),
  ('pv0-wan-2.7',                     'wan-2.7',                     15, 'job', 0.40,  to_timestamp(1753228800000 / 1000.0)),
  ('pv0-grok-imagine-video',          'grok-imagine-video',           8, 'job', 0.20,  to_timestamp(1753228800000 / 1000.0))
ON CONFLICT DO NOTHING;
