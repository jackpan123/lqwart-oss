INSERT INTO model_price (id, canonical_model_id, credits, unit, unit_cost_usd_est, variant, effective_at) VALUES
  ('pv101-kling-3-omni-edit-1080p', 'kling-3-omni-edit', 248, 'second', 0.168, '1080p', to_timestamp(1790640000))
ON CONFLICT DO NOTHING;
