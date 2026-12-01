ALTER TABLE creative_entity
  ADD COLUMN IF NOT EXISTS view_refs jsonb;
