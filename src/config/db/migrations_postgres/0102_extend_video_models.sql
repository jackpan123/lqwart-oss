INSERT INTO canonical_model (id, family, display_name, media_type, capabilities, status) VALUES
  ('flux-3-video-extend', 'flux', 'FLUX 3 Video', 'video', '{"extend":true}', 'live'),
  ('ltx-2.3-extend',      'ltx',  'LTX 2.3',      'video', '{"extend":true}', 'live')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_price (id, canonical_model_id, credits, unit, unit_cost_usd_est, variant, effective_at) VALUES
  ('pv102-flux-3-video-extend-720p',  'flux-3-video-extend', 619, 'second', 0.41, '720p',  to_timestamp(1790640000)),
  ('pv102-flux-3-video-extend-1080p', 'flux-3-video-extend', 796, 'second', 0.53, '1080p', to_timestamp(1790640000)),
  ('pv102-ltx-2.3-extend',            'ltx-2.3-extend',      160, 'second', 0.10, NULL,    to_timestamp(1790640000))
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_provider_route
  (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled, constraints)
VALUES
  ('fal-ex102:blackforestlabs/flux-3/extend-video', 'flux-3-video-extend', 'fal', 'blackforestlabs/flux-3/extend-video', 55, true, '["extend"]'),
  ('fal-ex102:fal-ai/ltx-2.3/extend-video',         'ltx-2.3-extend',      'fal', 'fal-ai/ltx-2.3/extend-video',         55, true, '["extend"]')
ON CONFLICT DO NOTHING;
