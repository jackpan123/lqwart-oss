UPDATE model_provider_route SET enabled = true, priority = 40
WHERE (id = 'minimax:MiniMax-H3-Max' AND canonical_model_id = 'minimax-h3-max' AND provider_slug = 'minimax')
   OR (id = 'minimax:speech-2.8-hd' AND canonical_model_id = 'minimax-speech-2-8-hd' AND provider_slug = 'minimax')
   OR (id = 'kling-direct:v1/videos/lip-sync' AND canonical_model_id = 'kling-lipsync-v1' AND provider_slug = 'kling');
