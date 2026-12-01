INSERT INTO canonical_model (id, family, display_name, media_type, capabilities, status) VALUES
  ('byteplus-vcube',     'byteplus', 'BytePlus vCube', 'video', '{"upscale":true}', 'live'),
  ('byteplus-vcube-pro', 'byteplus', 'BytePlus vCube', 'video', '{"upscale":true}', 'live')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_price (id, canonical_model_id, credits, unit, unit_cost_usd_est, variant, effective_at) VALUES
  ('pv104-byteplus-vcube-1080p-30fps',     'byteplus-vcube',      18, 'second', 0.0072, '1080p@30fps', to_timestamp(1790121600)),
  ('pv104-byteplus-vcube-1080p-60fps',     'byteplus-vcube',      36, 'second', 0.0144, '1080p@60fps', to_timestamp(1790121600)),
  ('pv104-byteplus-vcube-2k-30fps',        'byteplus-vcube',      36, 'second', 0.0144, '2k@30fps',    to_timestamp(1790121600)),
  ('pv104-byteplus-vcube-2k-60fps',        'byteplus-vcube',      54, 'second', 0.0288, '2k@60fps',    to_timestamp(1790121600)),
  ('pv104-byteplus-vcube-4k-30fps',        'byteplus-vcube',      54, 'second', 0.0288, '4k@30fps',    to_timestamp(1790121600)),
  ('pv104-byteplus-vcube-4k-60fps',        'byteplus-vcube',      89, 'second', 0.0576, '4k@60fps',    to_timestamp(1790121600)),
  ('pv104-byteplus-vcube-pro-1080p-30fps', 'byteplus-vcube-pro', 107, 'second', 0.072,  '1080p@30fps', to_timestamp(1790121600)),
  ('pv104-byteplus-vcube-pro-1080p-60fps', 'byteplus-vcube-pro', 213, 'second', 0.144,  '1080p@60fps', to_timestamp(1790121600)),
  ('pv104-byteplus-vcube-pro-2k-30fps',    'byteplus-vcube-pro', 213, 'second', 0.144,  '2k@30fps',    to_timestamp(1790121600)),
  ('pv104-byteplus-vcube-pro-2k-60fps',    'byteplus-vcube-pro', 425, 'second', 0.288,  '2k@60fps',    to_timestamp(1790121600)),
  ('pv104-byteplus-vcube-pro-4k-30fps',    'byteplus-vcube-pro', 425, 'second', 0.288,  '4k@30fps',    to_timestamp(1790121600)),
  ('pv104-byteplus-vcube-pro-4k-60fps',    'byteplus-vcube-pro', 849, 'second', 0.576,  '4k@60fps',    to_timestamp(1790121600))
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_provider_route
  (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled, constraints)
VALUES
  ('fal-up104:fal-ai/bytedance-upscaler/upscale/video',     'byteplus-vcube',     'fal', 'fal-ai/bytedance-upscaler/upscale/video', 55, true, '["upscale"]'),
  ('fal-up104-pro:fal-ai/bytedance-upscaler/upscale/video', 'byteplus-vcube-pro', 'fal', 'fal-ai/bytedance-upscaler/upscale/video', 55, true, '["upscale"]')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
UPDATE canonical_model SET status = 'hidden' WHERE id = 'flashvsr-upscale';
