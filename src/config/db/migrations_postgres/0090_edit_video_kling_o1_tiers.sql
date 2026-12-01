INSERT INTO model_price (id, canonical_model_id, credits, unit, unit_cost_usd_est, variant, effective_at) VALUES
  ('pv90-kling-o1-edit-720p',  'kling-o1-edit', 195, 'second', 0.126, '720p',  to_timestamp(1788912000)),
  ('pv90-kling-o1-edit-1080p', 'kling-o1-edit', 248, 'second', 0.168, '1080p', to_timestamp(1788912000))
ON CONFLICT DO NOTHING;
--> statement-breakpoint
UPDATE canonical_model SET display_name = 'Kling O1' WHERE id = 'kling-o1-edit';
