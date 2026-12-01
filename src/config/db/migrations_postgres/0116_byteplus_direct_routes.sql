INSERT INTO model_provider_route
  (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled, constraints)
VALUES

  ('byteplus:dreamina-seedance-2-5-260628',      'seedance-2.5',      'byteplus', 'dreamina-seedance-2-5-260628',      60, false, '["t2v","i2v"]'),
  ('byteplus:dreamina-seedance-2-0-260128',      'seedance-2.0',      'byteplus', 'dreamina-seedance-2-0-260128',      60, false, '["t2v","i2v"]'),
  ('byteplus:dreamina-seedance-2-0-fast-260128', 'seedance-2.0-fast', 'byteplus', 'dreamina-seedance-2-0-fast-260128', 60, false, '["t2v","i2v"]'),
  ('byteplus:dreamina-seedance-2-0-mini-260615', 'seedance-2.0-mini', 'byteplus', 'dreamina-seedance-2-0-mini-260615', 60, false, '["t2v","i2v"]'),

  ('byteplus:vision:realman_avatar_picture_omni_cv', 'omnihuman-1.5', 'byteplus', 'vision:realman_avatar_picture_omni_cv', 60, false, '["lipsync"]'),

  ('byteplus:vod:vcube:standard', 'byteplus-vcube',     'byteplus', 'vod:vcube:standard', 60, false, '["upscale"]'),
  ('byteplus:vod:vcube:pro',      'byteplus-vcube-pro', 'byteplus', 'vod:vcube:pro',      60, false, '["upscale"]'),

  ('byteplus:dola-seedream-5-0-pro-260628', 'seedream-5.0-pro',  'byteplus', 'dola-seedream-5-0-pro-260628', 60, false, '["t2i","i2i"]'),
  ('byteplus:seedream-5-0-lite-260128',     'seedream-5.0-lite', 'byteplus', 'seedream-5-0-lite-260128',     60, false, '["t2i","i2i"]'),
  ('byteplus:seedream-4-5-251128',          'seedream-4.5',      'byteplus', 'seedream-4-5-251128',          60, false, '["t2i","i2i"]'),
  ('byteplus:seedream-4-0-250828',          'seedream-4.0',      'byteplus', 'seedream-4-0-250828',          60, false, '["t2i","i2i"]')
ON CONFLICT (id) DO NOTHING;
