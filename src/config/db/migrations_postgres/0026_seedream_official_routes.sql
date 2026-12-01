INSERT INTO model_provider_route
  (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled, constraints)
VALUES
  ('seedream:dola-seedream-5-0-pro-260628', 'seedream-5.0-pro',  'seedream', 'dola-seedream-5-0-pro-260628', 60, false, '["t2i","i2i"]'),
  ('seedream:seedream-5-0-lite-260128',     'seedream-5.0-lite', 'seedream', 'seedream-5-0-lite-260128',     60, false, '["t2i","i2i"]'),
  ('seedream:seedream-4-5-251128',          'seedream-4.5',      'seedream', 'seedream-4-5-251128',          60, false, '["t2i","i2i"]'),
  ('seedream:seedream-4-0-250828',          'seedream-4.0',      'seedream', 'seedream-4-0-250828',          60, false, '["t2i","i2i"]')
ON CONFLICT (id) DO NOTHING;
