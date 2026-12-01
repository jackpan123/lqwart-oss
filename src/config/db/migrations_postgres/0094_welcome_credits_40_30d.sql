INSERT INTO config (name, value) VALUES
  ('initial_credits_enabled', 'true'),
  ('initial_credits_amount', '40'),
  ('initial_credits_valid_days', '30')
ON CONFLICT (name) DO UPDATE SET value = EXCLUDED.value;
