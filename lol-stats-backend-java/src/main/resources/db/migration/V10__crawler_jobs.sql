-- Queue of the standalone crawler (crawler/): match crawls and the daily leaderboard refresh.
-- Kept apart from jobs, so the backend's player refreshes never wait behind a crawl (the database is shared).
-- Higher priority runs first; a running job is never interrupted.
CREATE TABLE IF NOT EXISTS crawler_jobs (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  type           TEXT NOT NULL CHECK (type IN ('matches', 'leaderboard')),
  payload        JSONB NOT NULL DEFAULT '{}',
  status         TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'succeeded', 'failed')),
  priority       INT  NOT NULL DEFAULT 0,
  dedupe_key     TEXT,
  worker         TEXT,
  progress_done  INT  NOT NULL DEFAULT 0,
  progress_total INT  NOT NULL DEFAULT 0,
  result         JSONB,
  error          TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  started_at     TIMESTAMPTZ,
  finished_at    TIMESTAMPTZ
);
-- At most one active job per dedupe key (e.g. one match crawl per tier, one leaderboard per region).
CREATE UNIQUE INDEX IF NOT EXISTS crawler_jobs_active_dedupe_idx
  ON crawler_jobs (dedupe_key) WHERE dedupe_key IS NOT NULL AND status IN ('queued', 'running');
CREATE INDEX IF NOT EXISTS crawler_jobs_queue_idx ON crawler_jobs (status, priority DESC, created_at);

-- The backend no longer runs crawls or leaderboard refreshes: close the ones left in its queue.
UPDATE jobs SET status = 'failed', error = 'moved to the standalone crawler (crawler_jobs)', finished_at = now()
WHERE type IN ('crawl', 'leaderboard') AND status IN ('queued', 'running');
