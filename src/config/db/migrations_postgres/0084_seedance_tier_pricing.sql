INSERT INTO model_price (id, canonical_model_id, credits, unit, unit_cost_usd_est, variant, effective_at) VALUES
  ('pv84-seedance-2.0-480p',       'seedance-2.0',       213, 'second', 0.1345, '480p',  to_timestamp(1788825600)),
  ('pv84-seedance-2.0-720p',       'seedance-2.0',       460, 'second', 0.3034, '720p',  to_timestamp(1788825600)),
  ('pv84-seedance-2.0-1080p',      'seedance-2.0',      1008, 'second', 0.682,  '1080p', to_timestamp(1788825600)),
  ('pv84-seedance-2.0-4k',         'seedance-2.0',      2299, 'second', 1.555,  '4k',    to_timestamp(1788825600)),
  ('pv84-seedance-2.0-fast-480p',  'seedance-2.0-fast',  160, 'second', 0.1076, '480p',  to_timestamp(1788825600)),
  ('pv84-seedance-2.0-fast-720p',  'seedance-2.0-fast',  372, 'second', 0.2419, '720p',  to_timestamp(1788825600)),
  ('pv84-seedance-2.0-mini-480p',  'seedance-2.0-mini',  124, 'second', 0.0721, '480p',  to_timestamp(1788825600)),
  ('pv84-seedance-2.0-mini-720p',  'seedance-2.0-mini',  230, 'second', 0.1547, '720p',  to_timestamp(1788825600)),
  ('pv84-seedance-2.5-480p',       'seedance-2.5',       336, 'second', 0.2205, '480p',  to_timestamp(1788825600)),
  ('pv84-seedance-2.5-720p',       'seedance-2.5',       708, 'second', 0.4730, '720p',  to_timestamp(1788825600))
ON CONFLICT DO NOTHING;
