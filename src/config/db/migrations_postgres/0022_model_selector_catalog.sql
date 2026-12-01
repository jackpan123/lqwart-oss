INSERT INTO canonical_model (id, family, display_name, media_type, capabilities, status) VALUES
  ('seedream-5.0-pro',   'seedream',   'Seedream 5.0 Pro',  'image', '{"t2i":true,"i2i":true,"ref_images_max":10}', 'live'),
  ('gpt-image-1.5',      'gpt-image',  'GPT Image 1.5',     'image', '{"t2i":true,"i2i":true,"ref_images_max":16}', 'live'),
  ('qwen-image-max',     'qwen-image', 'qwen-image-max',    'image', '{"t2i":true,"i2i":true,"ref_images_max":3}',  'live'),
  ('qwen-image',         'qwen-image', 'Qwen Image',        'image', '{"t2i":true}',                                'live'),
  ('flux-2-klein-9b',    'flux',       'Flux 2 Klein 9B',   'image', '{"t2i":true,"i2i":true,"ref_images_max":4}',  'live'),
  ('juggernaut-xl',      'sdxl',       'Juggernaut XL',     'image', '{"t2i":true,"i2i":true,"ref_images_max":1}',  'hidden'),
  ('dynavision-xl',      'sdxl',       'DynaVision XL',     'image', '{"t2i":true,"i2i":true,"ref_images_max":1}',  'hidden'),
  ('wai-ani-ponyxl',     'sdxl',       'WAI-ANI PonyXL',    'image', '{"t2i":true,"i2i":true,"ref_images_max":1}',  'hidden')
ON CONFLICT (id) DO UPDATE SET
  family = excluded.family,
  display_name = excluded.display_name,
  media_type = excluded.media_type,
  capabilities = excluded.capabilities,
  status = excluded.status;
--> statement-breakpoint
INSERT INTO model_provider_route
  (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled, constraints)
VALUES
  ('fal:bytedance/seedream/v5/pro/text-to-image', 'seedream-5.0-pro', 'fal', 'bytedance/seedream/v5/pro/text-to-image', 50, true,  '["t2i"]'),
  ('fal-i2i:bytedance/seedream/v5/pro/edit',       'seedream-5.0-pro', 'fal', 'bytedance/seedream/v5/pro/edit',          55, true,  '["i2i"]'),
  ('fal:fal-ai/gpt-image-1.5',                    'gpt-image-1.5',    'fal', 'fal-ai/gpt-image-1.5',                    50, true,  '["t2i"]'),
  ('fal-i2i:fal-ai/gpt-image-1.5/edit',           'gpt-image-1.5',    'fal', 'fal-ai/gpt-image-1.5/edit',               55, true,  '["i2i"]'),
  ('fal:fal-ai/qwen-image-max/text-to-image',     'qwen-image-max',   'fal', 'fal-ai/qwen-image-max/text-to-image',     50, true,  '["t2i"]'),
  ('fal-i2i:fal-ai/qwen-image-max/edit',          'qwen-image-max',   'fal', 'fal-ai/qwen-image-max/edit',              55, true,  '["i2i"]'),
  ('fal:fal-ai/qwen-image',                       'qwen-image',       'fal', 'fal-ai/qwen-image',                       50, true,  '["t2i"]'),
  ('fal:fal-ai/flux-2/klein/9b',                  'flux-2-klein-9b',  'fal', 'fal-ai/flux-2/klein/9b',                  50, true,  '["t2i"]'),
  ('fal-i2i:fal-ai/flux-2/klein/9b/base/edit',    'flux-2-klein-9b',  'fal', 'fal-ai/flux-2/klein/9b/base/edit',        55, true,  '["i2i"]'),
  ('modal:juggernaut-xl-t2i',                     'juggernaut-xl',    'modal', 'juggernaut-xl-t2i',                     50, false, '["t2i"]'),
  ('modal:juggernaut-xl-i2i',                     'juggernaut-xl',    'modal', 'juggernaut-xl-i2i',                     55, false, '["i2i"]'),
  ('modal:dynavision-xl-t2i',                     'dynavision-xl',    'modal', 'dynavision-xl-t2i',                     50, false, '["t2i"]'),
  ('modal:dynavision-xl-i2i',                     'dynavision-xl',    'modal', 'dynavision-xl-i2i',                     55, false, '["i2i"]'),
  ('modal:wai-ani-ponyxl-t2i',                    'wai-ani-ponyxl',   'modal', 'wai-ani-ponyxl-t2i',                    50, false, '["t2i"]'),
  ('modal:wai-ani-ponyxl-i2i',                    'wai-ani-ponyxl',   'modal', 'wai-ani-ponyxl-i2i',                    55, false, '["i2i"]')
ON CONFLICT (id) DO UPDATE SET
  canonical_model_id = excluded.canonical_model_id,
  provider_slug = excluded.provider_slug,
  provider_model_id = excluded.provider_model_id,
  priority = excluded.priority,
  enabled = excluded.enabled,
  constraints = excluded.constraints;
--> statement-breakpoint
INSERT INTO model_price (id, canonical_model_id, credits, unit, unit_cost_usd_est, effective_at) VALUES
  ('pv0-seedream-5.0-pro', 'seedream-5.0-pro', 4, 'job', 0.070, to_timestamp(1786060800000 / 1000.0)),
  ('pv0-gpt-image-1.5',    'gpt-image-1.5',    4, 'job', 0.080, to_timestamp(1786060800000 / 1000.0)),
  ('pv0-qwen-image-max',   'qwen-image-max',   3, 'job', 0.060, to_timestamp(1786060800000 / 1000.0)),
  ('pv0-qwen-image',       'qwen-image',       1, 'job', 0.025, to_timestamp(1786060800000 / 1000.0)),
  ('pv0-flux-2-klein-9b',  'flux-2-klein-9b',  2, 'job', 0.035, to_timestamp(1786060800000 / 1000.0)),
  ('pv0-juggernaut-xl',    'juggernaut-xl',    2, 'job', 0.025, to_timestamp(1786060800000 / 1000.0)),
  ('pv0-dynavision-xl',    'dynavision-xl',    2, 'job', 0.025, to_timestamp(1786060800000 / 1000.0)),
  ('pv0-wai-ani-ponyxl',   'wai-ani-ponyxl',   2, 'job', 0.025, to_timestamp(1786060800000 / 1000.0))
ON CONFLICT DO NOTHING;
--> statement-breakpoint

UPDATE model_provider_route
SET enabled = false
WHERE provider_slug = 'openrouter'
  AND canonical_model_id IN (SELECT id FROM canonical_model WHERE media_type = 'image');
--> statement-breakpoint
UPDATE model_provider_route
SET enabled = false
WHERE id = 'modal:qwen-image-edit';
--> statement-breakpoint

UPDATE model_provider_route AS r
SET enabled = false
WHERE r.provider_slug = 'openrouter'
  AND r.enabled = true
  AND EXISTS (
    SELECT 1 FROM model_provider_route o
    WHERE o.canonical_model_id = r.canonical_model_id
      AND o.enabled = true
      AND o.provider_slug <> 'openrouter'
      AND o.priority < r.priority
  );
