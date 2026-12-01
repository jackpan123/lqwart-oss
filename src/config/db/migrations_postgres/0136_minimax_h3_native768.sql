UPDATE canonical_model
SET capabilities = (
  COALESCE(capabilities, '{}')::jsonb ||
  '{"t2v":true,"i2v":true,"ref2v":true}'::jsonb
)::text
WHERE id = 'minimax-h3';
--> statement-breakpoint

UPDATE model_provider_route
SET enabled = false, updated_at = now()
WHERE canonical_model_id = 'minimax-h3'
  AND provider_slug = 'fal';
--> statement-breakpoint

INSERT INTO model_price
  (id, canonical_model_id, credits, unit, unit_cost_usd_est, variant, effective_at)
VALUES
  ('pv136-minimax-h3-768p', 'minimax-h3', 89,  'second', 0.08, '768p', to_timestamp(1792454400)),
  ('pv136-minimax-h3-2k',   'minimax-h3', 195, 'second', 0.13, '2k',   to_timestamp(1792454400))
ON CONFLICT DO NOTHING;
--> statement-breakpoint

INSERT INTO model_provider_route
  (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled, constraints)
VALUES
  ('minimax:MiniMax-H3', 'minimax-h3', 'minimax', 'MiniMax-H3', 40, true, '["t2v","i2v","ref2v"]')
ON CONFLICT (id) DO UPDATE SET
  canonical_model_id = EXCLUDED.canonical_model_id,
  provider_slug = EXCLUDED.provider_slug,
  provider_model_id = EXCLUDED.provider_model_id,
  priority = EXCLUDED.priority,
  enabled = EXCLUDED.enabled,
  constraints = EXCLUDED.constraints,
  updated_at = now();
