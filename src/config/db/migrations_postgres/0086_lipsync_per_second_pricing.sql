INSERT INTO model_price (id, canonical_model_id, credits, unit, unit_cost_usd_est, effective_at) VALUES
  ('pv86-creatify-aurora',     'creatify-aurora',     107, 'second', 0.07,   to_timestamp(1788912000)),
  ('pv86-creatify-aurora-pro', 'creatify-aurora-pro', 213, 'second', 0.14,   to_timestamp(1788912000)),
  ('pv86-kling-avatar',        'kling-avatar',         89, 'second', 0.0562, to_timestamp(1788912000)),
  ('pv86-kling-avatar-pro',    'kling-avatar-pro',    177, 'second', 0.115,  to_timestamp(1788912000)),
  ('pv86-kling-lipsync-v1',    'kling-lipsync-v1',     18, 'second', 0.0028, to_timestamp(1788912000)),
  ('pv86-omnihuman-1.5',       'omnihuman-1.5',       248, 'second', 0.16,   to_timestamp(1788912000)),
  ('pv86-sync-lipsync-v3',     'sync-lipsync-v3',      89, 'second', 0.05,   to_timestamp(1788912000))
ON CONFLICT DO NOTHING;
