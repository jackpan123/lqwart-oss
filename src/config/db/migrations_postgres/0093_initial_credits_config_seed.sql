INSERT INTO config (name, value) VALUES
  ('initial_credits_enabled', 'true'),
  ('initial_credits_amount', '1768')
ON CONFLICT (name) DO UPDATE SET value = EXCLUDED.value;
--> statement-breakpoint
INSERT INTO config (name, value) VALUES
  ('initial_credits_valid_days', '30'),
  ('initial_credits_description', 'Welcome credits')
ON CONFLICT (name) DO NOTHING;
