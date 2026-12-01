INSERT INTO model_provider_route (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled) VALUES
  ('fal:google/nano-banana-2-lite',                        'gemini-3.1-flash-lite-image', 'fal', 'google/nano-banana-2-lite',                        50, true),
  ('fal:fal-ai/nano-banana-2',                             'gemini-3.1-flash-image',      'fal', 'fal-ai/nano-banana-2',                             50, true),
  ('fal:fal-ai/nano-banana-pro',                           'gemini-3-pro-image',          'fal', 'fal-ai/nano-banana-pro',                           50, true),
  ('fal:openai/gpt-image-2',                               'gpt-image-2',                 'fal', 'openai/gpt-image-2',                               50, true),
  ('fal:fal-ai/bytedance/seedream/v4.5/text-to-image',     'seedream-4.5',                'fal', 'fal-ai/bytedance/seedream/v4.5/text-to-image',     50, true),
  ('fal:fal-ai/veo3.1/lite',                               'veo-3.1-lite',                'fal', 'fal-ai/veo3.1/lite',                               50, true),
  ('fal:fal-ai/wan/v2.7/text-to-video',                    'wan-2.7',                     'fal', 'fal-ai/wan/v2.7/text-to-video',                    50, true),
  ('fal:xai/grok-imagine-video/text-to-video',             'grok-imagine-video',          'fal', 'xai/grok-imagine-video/text-to-video',             50, true)
ON CONFLICT DO NOTHING;
