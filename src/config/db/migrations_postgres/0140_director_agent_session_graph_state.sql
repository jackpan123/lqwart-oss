ALTER TABLE director_agent_session
  ADD COLUMN IF NOT EXISTS graph_state jsonb;
