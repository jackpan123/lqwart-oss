INSERT INTO canonical_model (id, family, display_name, media_type, capabilities, status) VALUES
  ('eleven-v3',                'elevenlabs', 'Eleven v3',              'audio', '{"tts_eleven_v3":true}',    'live'),
  ('minimax-speech-2-8-hd',    'minimax',    'MiniMax Speech 2.8 HD',  'audio', '{"tts_minimax_hd":true}',   'live'),
  ('minimax-speech-2-8-turbo', 'minimax',    'MiniMax Speech 2.8 Turbo','audio','{"tts_minimax_turbo":true}','live'),
  ('minimax-voice-design',     'minimax',    'MiniMax Voice Design',   'audio', '{"voice_design":true}',     'live')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_price (id, canonical_model_id, credits, unit, unit_cost_usd_est, effective_at) VALUES
  ('pa-atool2-eleven-v3',                'eleven-v3',                3, 'job', 0.06, to_timestamp(1787419000)),
  ('pa-atool2-minimax-speech-2-8-hd',    'minimax-speech-2-8-hd',    3, 'job', 0.05, to_timestamp(1787419000)),
  ('pa-atool2-minimax-speech-2-8-turbo', 'minimax-speech-2-8-turbo', 2, 'job', 0.03, to_timestamp(1787419000)),
  ('pa-atool2-minimax-voice-design',     'minimax-voice-design',     1, 'job', 0.02, to_timestamp(1787419000))
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_provider_route
  (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled, constraints)
VALUES
  ('fal-atool2:fal-ai/elevenlabs/tts/eleven-v3', 'eleven-v3',                'fal', 'fal-ai/elevenlabs/tts/eleven-v3', 55, true, '["tts_eleven_v3"]'),
  ('fal-atool2:fal-ai/minimax/speech-2.8-hd',    'minimax-speech-2-8-hd',    'fal', 'fal-ai/minimax/speech-2.8-hd',    55, true, '["tts_minimax_hd"]'),
  ('fal-atool2:fal-ai/minimax/speech-2.8-turbo', 'minimax-speech-2-8-turbo', 'fal', 'fal-ai/minimax/speech-2.8-turbo', 55, true, '["tts_minimax_turbo"]'),
  ('fal-atool2:fal-ai/minimax/voice-design',     'minimax-voice-design',     'fal', 'fal-ai/minimax/voice-design',     55, true, '["voice_design"]')
ON CONFLICT DO NOTHING;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS user_voice (
  id text PRIMARY KEY,
  owner_id text NOT NULL,
  name text NOT NULL,
  provider text NOT NULL DEFAULT 'minimax',
  provider_voice_id text NOT NULL,
  source_tool text NOT NULL,
  status text NOT NULL DEFAULT 'saved',
  job_id text REFERENCES job(id),
  preview_r2_key text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ck_user_voice_status CHECK (status IN ('preview', 'saved')),
  CONSTRAINT uq_user_voice_job UNIQUE (job_id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_user_voice_owner ON user_voice (owner_id, created_at);
