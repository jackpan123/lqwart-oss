CREATE INDEX IF NOT EXISTS "idx_job_director_story"
  ON "job" (
    (substring("input" from '"directorStoryId":"([^"]{1,100})"')),
    "created_at" DESC
  )
  WHERE substring("input" from '"directorStoryId":"([^"]{1,100})"') IS NOT NULL;
