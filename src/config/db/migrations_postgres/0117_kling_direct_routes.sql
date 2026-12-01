INSERT INTO model_provider_route
  (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled, constraints)
VALUES
  ('kling-direct:text-to-video/kling-3.0',                      'kling-3.0',            'kling', 'text-to-video/kling-3.0',                      60, false, '["t2v"]'),
  ('kling-direct:image-to-video/kling-3.0',                     'kling-3.0',            'kling', 'image-to-video/kling-3.0',                     60, false, '["i2v"]'),
  ('kling-direct:omni-video/kling-3.0-omni',                    'kling-3-omni-video',   'kling', 'omni-video/kling-3.0-omni',                    60, false, '["t2v","i2v"]'),
  ('kling-direct:v1/videos/text2video#kling-v2-6@pro',          'kling-2.6',            'kling', 'v1/videos/text2video#kling-v2-6@pro',          60, false, '["t2v"]'),
  ('kling-direct:v1/videos/image2video#kling-v2-6@pro',         'kling-2.6',            'kling', 'v1/videos/image2video#kling-v2-6@pro',         60, false, '["i2v"]'),
  ('kling-direct:v1/videos/text2video#kling-v2-5-turbo@pro',    'kling-2.5',            'kling', 'v1/videos/text2video#kling-v2-5-turbo@pro',    60, false, '["t2v"]'),
  ('kling-direct:v1/videos/image2video#kling-v2-5-turbo@pro',   'kling-2.5',            'kling', 'v1/videos/image2video#kling-v2-5-turbo@pro',   60, false, '["i2v"]'),
  ('kling-direct:motion-control/kling-3.0#720p',                'kling-v3-motion',      'kling', 'motion-control/kling-3.0#720p',                60, false, '["motion"]'),
  ('kling-direct:motion-control/kling-3.0#1080p',               'kling-v3-motion-pro',  'kling', 'motion-control/kling-3.0#1080p',               60, false, '["motion"]'),
  ('kling-direct:v1/videos/motion-control#kling-v2-6@std',      'kling-2-6-motion',     'kling', 'v1/videos/motion-control#kling-v2-6@std',      60, false, '["motion"]'),
  ('kling-direct:v1/videos/motion-control#kling-v2-6@pro',      'kling-2-6-motion-pro', 'kling', 'v1/videos/motion-control#kling-v2-6@pro',      60, false, '["motion"]'),
  ('kling-direct:v1/videos/lip-sync',                           'kling-lipsync-v1',     'kling', 'v1/videos/lip-sync',                           60, false, '["lipsync"]'),
  ('kling-direct:v1/videos/avatar/image2video@std',             'kling-avatar',         'kling', 'v1/videos/avatar/image2video@std',             60, false, '["lipsync"]'),
  ('kling-direct:v1/videos/avatar/image2video@pro',             'kling-avatar-pro',     'kling', 'v1/videos/avatar/image2video@pro',             60, false, '["lipsync"]'),
  ('kling-direct:v1/images/generations#kling-v3',               'kling-3-omni',         'kling', 'v1/images/generations#kling-v3',               60, false, '["t2i","i2i"]'),
  ('kling-direct:v1/images/generations#kling-image-o1',         'kling-o1',             'kling', 'v1/images/generations#kling-image-o1',         60, false, '["t2i","i2i"]')
ON CONFLICT (id) DO NOTHING;
