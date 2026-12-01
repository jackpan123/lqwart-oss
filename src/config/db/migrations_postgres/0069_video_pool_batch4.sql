INSERT INTO canonical_model (id, family, display_name, media_type, capabilities, status) VALUES
  ('gemini-omni-flash-1.1', 'gemini', 'Gemini Omni 1.1 Flash', 'video', '{"t2v":true,"i2v":true,"audio":true}', 'live'),
  ('ltx-2.5',               'ltx',    'LTX 2.5',               'video', '{"t2v":true,"i2v":true,"audio":true}', 'live'),
  ('ltx-2.5-pro',           'ltx',    'LTX 2.5 Pro',           'video', '{"t2v":true,"i2v":true,"audio":true}', 'live')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_price (id, canonical_model_id, credits, unit, unit_cost_usd_est, effective_at) VALUES
  ('pv69-gemini-omni-flash-1.1', 'gemini-omni-flash-1.1', 160, 'second', 0.10, to_timestamp(1788220800)),
  ('pv69-ltx-2.5',               'ltx-2.5',               195, 'second', 0.13, to_timestamp(1788220800)),
  ('pv69-ltx-2.5-pro',           'ltx-2.5-pro',           266, 'second', 0.17, to_timestamp(1788220800))
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_provider_route
  (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled, constraints)
VALUES
  ('fal-i2v69:google/gemini-omni-flash/v1.1/image-to-video', 'gemini-omni-flash-1.1', 'fal', 'google/gemini-omni-flash/v1.1/image-to-video', 55, true, '["i2v"]'),
  ('fal-t2v69:google/gemini-omni-flash/v1.1/text-to-video',  'gemini-omni-flash-1.1', 'fal', 'google/gemini-omni-flash/v1.1/text-to-video',  50, true, '["t2v"]'),
  ('fal-i2v69:lightricks/ltx-2.5/image-to-video/fast',       'ltx-2.5',               'fal', 'lightricks/ltx-2.5/image-to-video/fast',       55, true, '["i2v"]'),
  ('fal-t2v69:lightricks/ltx-2.5/text-to-video/fast',        'ltx-2.5',               'fal', 'lightricks/ltx-2.5/text-to-video/fast',        50, true, '["t2v"]'),
  ('fal-i2v69:lightricks/ltx-2.5/image-to-video/pro',        'ltx-2.5-pro',           'fal', 'lightricks/ltx-2.5/image-to-video/pro',        55, true, '["i2v"]'),
  ('fal-t2v69:lightricks/ltx-2.5/text-to-video/pro',         'ltx-2.5-pro',           'fal', 'lightricks/ltx-2.5/text-to-video/pro',         50, true, '["t2v"]')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
UPDATE canonical_model SET status = 'hidden' WHERE id = 'ltx-2.3';
--> statement-breakpoint
UPDATE canonical_model SET status = 'deprecated' WHERE id = 'veo-3';
