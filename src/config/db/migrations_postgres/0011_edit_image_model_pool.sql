INSERT INTO canonical_model (id, family, display_name, media_type, capabilities, status) VALUES
  ('nano-banana-pro-edit',   'gemini-image', 'Nano Banana Pro',   'image', '{"i2i":true}', 'live'),
  ('nano-banana-2-edit',     'gemini-image', 'Nano Banana 2',     'image', '{"i2i":true}', 'live'),
  ('nano-banana-edit',       'gemini-image', 'Nano Banana',       'image', '{"i2i":true}', 'live'),
  ('wan-2.7-image-pro-edit', 'wan-image',    'Wan 2.7 Image Pro', 'image', '{"i2i":true}', 'live')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_provider_route (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled) VALUES
  ('fal:nano-banana-pro/edit',   'nano-banana-pro-edit',   'fal', 'fal-ai/nano-banana-pro/edit',   50, true),
  ('fal:nano-banana-2/edit',     'nano-banana-2-edit',     'fal', 'fal-ai/nano-banana-2/edit',     50, true),
  ('fal:nano-banana/edit',       'nano-banana-edit',       'fal', 'fal-ai/nano-banana/edit',       50, true),
  ('fal:wan/v2.7/pro/edit',      'wan-2.7-image-pro-edit', 'fal', 'fal-ai/wan/v2.7/pro/edit',      50, true)
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_price (id, canonical_model_id, credits, unit, unit_cost_usd_est, effective_at) VALUES
  ('pv0-nano-banana-pro-edit',   'nano-banana-pro-edit',   5, 'job', 0.15,  to_timestamp(1786579200000 / 1000.0)),
  ('pv0-nano-banana-2-edit',     'nano-banana-2-edit',     3, 'job', 0.08,  to_timestamp(1786579200000 / 1000.0)),
  ('pv0-nano-banana-edit',       'nano-banana-edit',       2, 'job', 0.039, to_timestamp(1786579200000 / 1000.0)),
  ('pv0-wan-2.7-image-pro-edit', 'wan-2.7-image-pro-edit', 3, 'job', 0.075, to_timestamp(1786579200000 / 1000.0))
ON CONFLICT DO NOTHING;
