UPDATE canonical_model
SET capabilities = (COALESCE(capabilities, '{}')::jsonb || '{"ref2v":true}'::jsonb)::text
WHERE id = 'seedance-2.5';
--> statement-breakpoint
INSERT INTO model_provider_route
  (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled, constraints)
VALUES
  ('byteplus-ref2v:dreamina-seedance-2-5-260628', 'seedance-2.5', 'byteplus', 'dreamina-seedance-2-5-260628#ref2v', 40, true, '["ref2v"]')
ON CONFLICT (id) DO NOTHING;
