ALTER TABLE director_agent_event
  ADD COLUMN IF NOT EXISTS rewound_at timestamptz;
