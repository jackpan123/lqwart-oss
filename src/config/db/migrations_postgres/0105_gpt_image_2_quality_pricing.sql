INSERT INTO model_price (id, canonical_model_id, credits, unit, unit_cost_usd_est, variant, effective_at) VALUES
  ('pv105-gpt-image-2-low',    'gpt-image-2',  89, 'job', 0.006, '~low',    to_timestamp(1790726400)),
  ('pv105-gpt-image-2-medium', 'gpt-image-2',  89, 'job', 0.053, '~medium', to_timestamp(1790726400)),
  ('pv105-gpt-image-2-high',   'gpt-image-2', 319, 'job', 0.211, '~high',   to_timestamp(1790726400))
ON CONFLICT DO NOTHING;
