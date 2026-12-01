INSERT INTO canonical_model (id, family, display_name, media_type, capabilities, status) VALUES
  ('ltx-2.5-a2v',     'ltx', 'LTX 2.5 Audio-to-Video',     'video', '{"a2v":true,"audio":true}', 'live'),
  ('ltx-2.5-a2v-pro', 'ltx', 'LTX 2.5 Audio-to-Video Pro', 'video', '{"a2v":true,"audio":true}', 'live')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_price (id, canonical_model_id, credits, unit, unit_cost_usd_est, effective_at) VALUES
  ('pv85-ltx-2.5-a2v',     'ltx-2.5-a2v',     195, 'second', 0.13, to_timestamp(1788825600)),
  ('pv85-ltx-2.5-a2v-pro', 'ltx-2.5-a2v-pro', 266, 'second', 0.17, to_timestamp(1788825600))
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_provider_route
  (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled, constraints)
VALUES
  ('fal-a2v85:lightricks/ltx-2.5/audio-to-video/fast', 'ltx-2.5-a2v',     'fal', 'lightricks/ltx-2.5/audio-to-video/fast', 50, true, '["a2v"]'),
  ('fal-a2v85:lightricks/ltx-2.5/audio-to-video/pro',  'ltx-2.5-a2v-pro', 'fal', 'lightricks/ltx-2.5/audio-to-video/pro',  50, true, '["a2v"]')
ON CONFLICT DO NOTHING;
