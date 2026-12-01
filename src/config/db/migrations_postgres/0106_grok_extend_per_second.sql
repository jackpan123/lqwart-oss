INSERT INTO model_price (id, canonical_model_id, credits, unit, unit_cost_usd_est, variant, effective_at) VALUES
  ('pv106-grok-extend-video', 'grok-extend-video', 107, 'second', 0.07, NULL, to_timestamp(1790726400))
ON CONFLICT DO NOTHING;
