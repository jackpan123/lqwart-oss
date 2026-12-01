INSERT INTO model_price (id, canonical_model_id, credits, unit, unit_cost_usd_est, effective_at) VALUES
  ('pa-atool-cassette-music-full-v2', 'cassette-music-full', 10, 'job', 0.06, to_timestamp(1786924801))
ON CONFLICT DO NOTHING;
