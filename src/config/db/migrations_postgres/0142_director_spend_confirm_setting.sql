CREATE TABLE IF NOT EXISTS director_spend_confirm_setting (
  user_id text NOT NULL,
  project_id text NOT NULL,
  skip_image boolean NOT NULL DEFAULT false,
  skip_audio boolean NOT NULL DEFAULT false,
  skip_video boolean NOT NULL DEFAULT false,
  cooldown_enabled boolean NOT NULL DEFAULT true,
  threshold_credits integer NOT NULL DEFAULT 300,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, project_id)
);
