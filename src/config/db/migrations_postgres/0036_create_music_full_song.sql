INSERT INTO canonical_model (id, family, display_name, media_type, capabilities, status) VALUES
  ('cassette-music-full', 'cassette', 'Cassette Music', 'audio', '{"music_long":true}', 'live')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_price (id, canonical_model_id, credits, unit, unit_cost_usd_est, effective_at) VALUES
  ('pa-atool-cassette-music-full', 'cassette-music-full', 5, 'job', 0.06, to_timestamp(1786924800))
ON CONFLICT DO NOTHING;
--> statement-breakpoint

INSERT INTO model_provider_route
  (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled, constraints)
VALUES
  ('fal-atool:cassetteai/music-generator', 'cassette-music-full', 'fal', 'cassetteai/music-generator', 55, true, '["music_long"]')
ON CONFLICT DO NOTHING;
