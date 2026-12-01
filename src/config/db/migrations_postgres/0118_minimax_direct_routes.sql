INSERT INTO canonical_model (id, family, display_name, media_type, capabilities, status) VALUES
  ('minimax-h3', 'minimax', 'MiniMax H3', 'video', '{"t2v":true,"i2v":true,"audio":true}', 'hidden')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_provider_route
  (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled, constraints)
VALUES
  ('minimax:speech-2.8-hd',        'minimax-speech-2-8-hd',    'minimax', 'speech-2.8-hd',    60, false, '["tts_minimax_hd"]'),
  ('minimax:speech-2.8-turbo',     'minimax-speech-2-8-turbo', 'minimax', 'speech-2.8-turbo', 60, false, '["tts_minimax_turbo"]'),
  ('minimax:voice-design',         'minimax-voice-design',     'minimax', 'voice-design',     60, false, '["voice_design"]'),
  ('minimax:voice-clone',          'minimax-voice-clone',      'minimax', 'voice-clone',      60, false, '["clone"]'),
  ('minimax:MiniMax-H3-Max',       'minimax-h3-max',           'minimax', 'MiniMax-H3-Max',   60, false, '["t2v","i2v"]'),
  ('minimax-turbo:MiniMax-H3-Max', 'minimax-h3-max-turbo',     'minimax', 'MiniMax-H3-Max',   60, false, '["t2v","i2v"]'),
  ('minimax:MiniMax-H3',           'minimax-h3',               'minimax', 'MiniMax-H3',       60, false, '["t2v","i2v"]')
ON CONFLICT (id) DO NOTHING;
