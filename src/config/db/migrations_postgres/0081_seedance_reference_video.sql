UPDATE canonical_model
SET capabilities = (COALESCE(capabilities, '{}')::jsonb || '{"ref2v":true}'::jsonb)::text
WHERE id IN ('seedance-2.0', 'seedance-2.0-fast');
--> statement-breakpoint
INSERT INTO model_provider_route
  (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled, constraints)
VALUES
  ('fal-ref2v81:seedance-2.0', 'seedance-2.0', 'fal', 'bytedance/seedance-2.0/reference-to-video', 50, true, '["ref2v"]'),
  ('fal-ref2v81:seedance-2.0-fast', 'seedance-2.0-fast', 'fal', 'bytedance/seedance-2.0/fast/reference-to-video', 50, true, '["ref2v"]')
ON CONFLICT DO NOTHING;
