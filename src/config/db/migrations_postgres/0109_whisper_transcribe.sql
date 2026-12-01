INSERT INTO canonical_model (id, family, display_name, media_type, capabilities, status) VALUES
  ('whisper-1', 'openai', 'Whisper 1', 'audio', '{"transcribe":true}', 'live')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_price (id, canonical_model_id, credits, unit, unit_cost_usd_est, effective_at) VALUES
  ('pv109-whisper-1', 'whisper-1', 1, 'second', 0.00022, to_timestamp(1791763200))
ON CONFLICT DO NOTHING;
--> statement-breakpoint

INSERT INTO model_provider_route
  (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled, constraints)
VALUES
  ('fal-atool:fal-ai/whisper', 'whisper-1', 'fal', 'fal-ai/whisper', 55, true, '["transcribe"]')
ON CONFLICT DO NOTHING;
