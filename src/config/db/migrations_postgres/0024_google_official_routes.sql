INSERT INTO model_provider_route
  (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled, constraints)
VALUES
  ('google:gemini-3-pro-image-preview', 'gemini-3-pro-image',     'google', 'gemini-3-pro-image-preview',     60, false, '["t2i","i2i"]'),
  ('google:gemini-3.1-flash-image-preview', 'gemini-3.1-flash-image', 'google', 'gemini-3.1-flash-image-preview', 60, false, '["t2i","i2i"]'),
  ('google:gemini-2.5-flash-image',     'gemini-2.5-flash-image', 'google', 'gemini-2.5-flash-image',         60, false, '["t2i","i2i"]')
ON CONFLICT (id) DO NOTHING;
