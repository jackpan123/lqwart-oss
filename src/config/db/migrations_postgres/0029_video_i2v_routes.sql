UPDATE model_provider_route SET constraints = '["t2v"]' WHERE id IN (
  'fal:fal-ai/veo3.1/lite',
  'fal:fal-ai/wan/v2.7/text-to-video',
  'fal:xai/grok-imagine-video/text-to-video'
);
--> statement-breakpoint
INSERT INTO model_provider_route
  (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled, constraints)
VALUES
  ('fal-i2v:fal-ai/veo3.1/lite/image-to-video',          'veo-3.1-lite',       'fal', 'fal-ai/veo3.1/lite/image-to-video',          55, true, '["i2v"]'),
  ('fal-i2v:fal-ai/wan/v2.7/image-to-video',             'wan-2.7',            'fal', 'fal-ai/wan/v2.7/image-to-video',             55, true, '["i2v"]'),
  ('fal-i2v:xai/grok-imagine-video/image-to-video',      'grok-imagine-video', 'fal', 'xai/grok-imagine-video/image-to-video',      55, true, '["i2v"]')
ON CONFLICT (id) DO NOTHING;
--> statement-breakpoint
