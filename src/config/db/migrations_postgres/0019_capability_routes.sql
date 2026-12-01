UPDATE model_provider_route SET constraints = '["t2i"]' WHERE id IN (
  'fal:google/nano-banana-2-lite',
  'fal:fal-ai/nano-banana-2',
  'fal:fal-ai/nano-banana-pro',
  'fal:openai/gpt-image-2',
  'fal:fal-ai/bytedance/seedream/v4.5/text-to-image',
  'openrouter:google/gemini-3.1-flash-lite-image',
  'openrouter:google/gemini-3.1-flash-image',
  'openrouter:google/gemini-3-pro-image',
  'openrouter:openai/gpt-image-2',
  'openrouter:bytedance-seed/seedream-4.5'
);
--> statement-breakpoint

INSERT INTO model_provider_route (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled, constraints) VALUES
  ('fal-i2i:google/nano-banana-2-lite/edit',      'gemini-3.1-flash-lite-image', 'fal', 'google/nano-banana-2-lite/edit',      55, true, '["i2i"]'),
  ('fal-i2i:fal-ai/nano-banana-2/edit',           'gemini-3.1-flash-image',      'fal', 'fal-ai/nano-banana-2/edit',           55, true, '["i2i"]'),
  ('fal-i2i:fal-ai/nano-banana-pro/edit',         'gemini-3-pro-image',          'fal', 'fal-ai/nano-banana-pro/edit',         55, true, '["i2i"]'),
  ('fal-i2i:openai/gpt-image-2/edit',             'gpt-image-2',                 'fal', 'openai/gpt-image-2/edit',             55, true, '["i2i"]'),
  ('fal-i2i:fal-ai/bytedance/seedream/v4.5/edit', 'seedream-4.5',                'fal', 'fal-ai/bytedance/seedream/v4.5/edit', 55, true, '["i2i"]')
ON CONFLICT DO NOTHING;
--> statement-breakpoint

INSERT INTO canonical_model (id, family, display_name, media_type, capabilities, status) VALUES
  ('grok-imagine', 'grok', 'Grok Imagine', 'image', '{"t2i":true,"i2i":true}', 'live')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_provider_route (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled, constraints) VALUES
  ('fal:xai/grok-imagine',          'grok-imagine', 'fal', 'xai/grok-imagine',      50, true, '["t2i"]'),
  ('fal-i2i:xai/grok-imagine/edit', 'grok-imagine', 'fal', 'xai/grok-imagine/edit', 55, true, '["i2i"]')
ON CONFLICT DO NOTHING;
--> statement-breakpoint

INSERT INTO model_price (id, canonical_model_id, credits, unit, unit_cost_usd_est, effective_at) VALUES
  ('pv0-grok-imagine', 'grok-imagine', 3, 'job', 0.07, to_timestamp(1786060800000 / 1000.0))
ON CONFLICT DO NOTHING;
