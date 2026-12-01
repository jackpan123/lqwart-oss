UPDATE canonical_model
SET capabilities = (COALESCE(capabilities, '{}')::jsonb - 'ref2v')::text
WHERE id = 'minimax-h3';
--> statement-breakpoint

UPDATE model_provider_route
SET constraints = '["t2v","i2v"]', updated_at = now()
WHERE id = 'minimax:MiniMax-H3'
  AND canonical_model_id = 'minimax-h3';
--> statement-breakpoint

INSERT INTO model_price
  (id, canonical_model_id, credits, unit, unit_cost_usd_est, variant, effective_at)
VALUES
  ('pv137-minimax-h3-768p', 'minimax-h3', 114, 'second', 0.08, '768p', to_timestamp(1792540800))
ON CONFLICT DO NOTHING;
