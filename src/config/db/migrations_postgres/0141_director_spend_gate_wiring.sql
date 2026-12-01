ALTER TABLE director_spend_quote
  ADD COLUMN IF NOT EXISTS payload jsonb;
--> statement-breakpoint
ALTER TABLE user_ui_setting
  ADD COLUMN IF NOT EXISTS director_spend_auto_confirm boolean;
