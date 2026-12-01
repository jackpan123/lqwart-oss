ALTER TABLE director_clip
  ADD COLUMN IF NOT EXISTS volume double precision NOT NULL DEFAULT 1;
