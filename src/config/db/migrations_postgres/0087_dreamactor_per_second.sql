INSERT INTO model_price (id, canonical_model_id, credits, unit, unit_cost_usd_est, effective_at) VALUES
  ('pv87-dreamactor-v2', 'dreamactor-v2', 107, 'second', 0.0625, to_timestamp(1788912000))
ON CONFLICT DO NOTHING;
