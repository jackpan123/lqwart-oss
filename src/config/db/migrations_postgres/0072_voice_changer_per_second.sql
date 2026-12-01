INSERT INTO model_price (id, canonical_model_id, credits, unit, unit_cost_usd_est, effective_at) VALUES
  ('pa72-eleven-voice-changer-second', 'eleven-voice-changer', 18, 'second', 0.011, to_timestamp(1788220800))
ON CONFLICT DO NOTHING;
