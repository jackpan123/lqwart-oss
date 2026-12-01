INSERT INTO model_price (id, canonical_model_id, credits, unit, unit_cost_usd_est, variant, effective_at) VALUES
  ('pv82-kling-3-omni-video-720p',        'kling-3-omni-video', 124, 'second', 0.084, '720p',        to_timestamp(1788739200)),
  ('pv82-kling-3-omni-video-720p-audio',  'kling-3-omni-video', 177, 'second', 0.112, '720p+audio',  to_timestamp(1788739200)),
  ('pv82-kling-3-omni-video-1080p',       'kling-3-omni-video', 177, 'second', 0.112, '1080p',       to_timestamp(1788739200)),
  ('pv82-kling-3-omni-video-1080p-audio', 'kling-3-omni-video', 248, 'second', 0.168, '1080p+audio', to_timestamp(1788739200)),
  ('pv82-kling-3-omni-video-4k',          'kling-3-omni-video', 619, 'second', 0.42,  '4k',          to_timestamp(1788739200)),
  ('pv82-kling-3-omni-video-4k-audio',    'kling-3-omni-video', 619, 'second', 0.42,  '4k+audio',    to_timestamp(1788739200))
ON CONFLICT DO NOTHING;
