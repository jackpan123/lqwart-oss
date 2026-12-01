ALTER TABLE ori_generation
  ADD COLUMN IF NOT EXISTS form_values jsonb;
