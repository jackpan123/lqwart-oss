UPDATE canonical_model SET status = 'live' WHERE id = 'veo-3.1-lite';
--> statement-breakpoint
UPDATE canonical_model
SET capabilities = (COALESCE(capabilities, '{}')::jsonb || '{"ref2v":true}'::jsonb)::text
WHERE id = 'veo-3.1';
--> statement-breakpoint
INSERT INTO canonical_model (id, family, display_name, media_type, capabilities, status) VALUES
  ('veo-3.1-fast', 'veo', 'Veo 3.1 Fast', 'video', '{"t2v":true,"ref2v":true,"audio":true}', 'live')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_price (id, canonical_model_id, credits, unit, unit_cost_usd_est, variant, effective_at) VALUES
  ('pv103-veo-3.1-lite-720p',        'veo-3.1-lite',  54, 'second', 0.03, '720p',        to_timestamp(1790640000)),
  ('pv103-veo-3.1-lite-720p-audio',  'veo-3.1-lite',  89, 'second', 0.05, '720p+audio',  to_timestamp(1790640000)),
  ('pv103-veo-3.1-lite-1080p',       'veo-3.1-lite',  89, 'second', 0.05, '1080p',       to_timestamp(1790640000)),
  ('pv103-veo-3.1-lite-1080p-audio', 'veo-3.1-lite', 124, 'second', 0.08, '1080p+audio', to_timestamp(1790640000)),
  ('pv103-veo-3.1-fast-720p',        'veo-3.1-fast', 160, 'second', 0.10, '720p',        to_timestamp(1790640000)),
  ('pv103-veo-3.1-fast-720p-audio',  'veo-3.1-fast', 230, 'second', 0.15, '720p+audio',  to_timestamp(1790640000)),
  ('pv103-veo-3.1-fast-1080p',       'veo-3.1-fast', 160, 'second', 0.10, '1080p',       to_timestamp(1790640000)),
  ('pv103-veo-3.1-fast-1080p-audio', 'veo-3.1-fast', 230, 'second', 0.15, '1080p+audio', to_timestamp(1790640000)),
  ('pv103-veo-3.1-fast-4k',          'veo-3.1-fast', 442, 'second', 0.30, '4k',          to_timestamp(1790640000)),
  ('pv103-veo-3.1-fast-4k-audio',    'veo-3.1-fast', 531, 'second', 0.35, '4k+audio',    to_timestamp(1790640000))
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_provider_route
  (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled, constraints)
VALUES
  ('fal-t2v103:fal-ai/veo3.1/fast',                        'veo-3.1-fast', 'fal', 'fal-ai/veo3.1/fast',                        50, true, '["t2v"]'),
  ('fal-ref2v103:fal-ai/veo3.1/fast/reference-to-video',   'veo-3.1-fast', 'fal', 'fal-ai/veo3.1/fast/reference-to-video',   50, true, '["ref2v"]'),
  ('fal-ref2v103:fal-ai/veo3.1/reference-to-video',        'veo-3.1',      'fal', 'fal-ai/veo3.1/reference-to-video',        50, true, '["ref2v"]')
ON CONFLICT DO NOTHING;
