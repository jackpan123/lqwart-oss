ALTER TABLE canonical_model DROP CONSTRAINT IF EXISTS ck_canonical_model_media_type;
--> statement-breakpoint
ALTER TABLE canonical_model ADD CONSTRAINT ck_canonical_model_media_type
  CHECK (media_type IN ('image', 'video', 'audio', 'world'));
--> statement-breakpoint
INSERT INTO canonical_model (id, family, display_name, media_type, capabilities, status) VALUES
  ('hunyuan-world-pano',  'hunyuan-world', 'HunyuanWorld Pano',    'image', '{"pano":true}',  'live'),
  ('hunyuan-world-3d',    'hunyuan-world', 'HunyuanWorld 3D',      'world', '{"scene":true}', 'live'),
  ('world-shot-seedream', 'seedream',      'World Shot (Seedream)','image', '{"shot":true}',  'live')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_price (id, canonical_model_id, credits, unit, unit_cost_usd_est, effective_at) VALUES
  ('pw-world-pano',  'hunyuan-world-pano',  50,  'job', 0.15, to_timestamp(1787011200)),
  ('pw-world-3d',    'hunyuan-world-3d',    500, 'job', 0.40, to_timestamp(1787011200)),
  ('pw-world-shot',  'world-shot-seedream', 30,  'job', 0.05, to_timestamp(1787011200))
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_provider_route
  (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled, constraints)
VALUES
  ('fal-world:fal-ai/hunyuan_world',                'hunyuan-world-pano',  'fal', 'fal-ai/hunyuan_world',                55, true, '["pano"]'),
  ('fal-world:fal-ai/hunyuan_world/image-to-world', 'hunyuan-world-3d',    'fal', 'fal-ai/hunyuan_world/image-to-world', 55, true, '["scene"]'),
  ('fal-world:bytedance/seedream/v5/pro/edit',      'world-shot-seedream', 'fal', 'bytedance/seedream/v5/pro/edit',      55, true, '["shot"]')
ON CONFLICT DO NOTHING;
--> statement-breakpoint

ALTER TABLE creative_entity ADD COLUMN IF NOT EXISTS world_status text;
--> statement-breakpoint
ALTER TABLE creative_entity ADD COLUMN IF NOT EXISTS world_pano_r2_key text;
--> statement-breakpoint
ALTER TABLE creative_entity ADD COLUMN IF NOT EXISTS world_scene_r2_key text;
--> statement-breakpoint
ALTER TABLE creative_entity ADD COLUMN IF NOT EXISTS world_scene_content_type text;
--> statement-breakpoint
ALTER TABLE creative_entity ADD COLUMN IF NOT EXISTS world_pano_job_id text;
--> statement-breakpoint
ALTER TABLE creative_entity ADD COLUMN IF NOT EXISTS world_scene_job_id text;
--> statement-breakpoint

ALTER TABLE creative_entity DROP CONSTRAINT IF EXISTS ck_creative_entity_world_status;
--> statement-breakpoint
ALTER TABLE creative_entity ADD CONSTRAINT ck_creative_entity_world_status
  CHECK (world_status IS NULL OR world_status IN ('draft', 'building', 'ready'));
