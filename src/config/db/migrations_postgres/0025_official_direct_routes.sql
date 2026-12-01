INSERT INTO model_provider_route
  (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled, constraints)
VALUES
  ('xai:grok-imagine-image-2.0', 'grok-imagine',  'xai',    'grok-imagine-image-2.0', 60, false, '["t2i","i2i"]'),
  ('reve:latest',                'reve',          'reve',   'latest',                 60, false, '["t2i","i2i"]'),
  ('openai:gpt-image-1.5',       'gpt-image-1.5', 'openai', 'gpt-image-1.5',          60, false, '["t2i","i2i"]')
ON CONFLICT (id) DO NOTHING;
