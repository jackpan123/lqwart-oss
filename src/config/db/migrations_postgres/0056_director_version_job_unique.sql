CREATE UNIQUE INDEX IF NOT EXISTS uq_director_shot_version_job
  ON director_shot_version (job_id)
  WHERE job_id IS NOT NULL;
