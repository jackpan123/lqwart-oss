ALTER TABLE director_story
  ADD COLUMN IF NOT EXISTS storyboard_plan jsonb;
