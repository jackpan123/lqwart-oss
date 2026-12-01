INSERT INTO canonical_model (id, family, display_name, media_type, capabilities, status) VALUES
  ('eleven-tts-multilingual-v2', 'elevenlabs', 'Eleven Multilingual v2', 'audio', '{"tts":true}',   'live'),
  ('lyria2',                     'lyria',      'Lyria 2',                'audio', '{"music":true}', 'live'),
  ('eleven-sound-effects',       'elevenlabs', 'Eleven Text to Sound v2','audio', '{"sfx":true}',   'live'),
  ('minimax-voice-clone',        'minimax',    'MiniMax Voice Clone',    'audio', '{"clone":true}', 'live'),
  ('eleven-voice-changer',       'elevenlabs', 'Eleven English STS v2',  'audio', '{"sts":true}',   'live')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO model_price (id, canonical_model_id, credits, unit, unit_cost_usd_est, effective_at) VALUES
  ('pa-atool-eleven-tts-multilingual-v2', 'eleven-tts-multilingual-v2',  3, 'job', 0.05, to_timestamp(1786924800)),
  ('pa-atool-lyria2',                     'lyria2',                      5, 'job', 0.10, to_timestamp(1786924800)),
  ('pa-atool-eleven-sound-effects',       'eleven-sound-effects',        3, 'job', 0.05, to_timestamp(1786924800)),
  ('pa-atool-minimax-voice-clone',        'minimax-voice-clone',        12, 'job', 0.30, to_timestamp(1786924800)),
  ('pa-atool-eleven-voice-changer',       'eleven-voice-changer',        5, 'job', 0.10, to_timestamp(1786924800))
ON CONFLICT DO NOTHING;
--> statement-breakpoint

INSERT INTO model_provider_route
  (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled, constraints)
VALUES
  ('fal-atool:fal-ai/elevenlabs/tts/multilingual-v2', 'eleven-tts-multilingual-v2', 'fal', 'fal-ai/elevenlabs/tts/multilingual-v2', 55, true, '["tts"]'),
  ('fal-atool:fal-ai/lyria2',                         'lyria2',                     'fal', 'fal-ai/lyria2',                         55, true, '["music"]'),
  ('fal-atool:fal-ai/elevenlabs/sound-effects',       'eleven-sound-effects',       'fal', 'fal-ai/elevenlabs/sound-effects',       55, true, '["sfx"]'),
  ('fal-atool:fal-ai/minimax/voice-clone',            'minimax-voice-clone',        'fal', 'fal-ai/minimax/voice-clone',            55, true, '["clone"]'),
  ('fal-atool:fal-ai/elevenlabs/voice-changer',       'eleven-voice-changer',       'fal', 'fal-ai/elevenlabs/voice-changer',       55, true, '["sts"]')
ON CONFLICT DO NOTHING;
