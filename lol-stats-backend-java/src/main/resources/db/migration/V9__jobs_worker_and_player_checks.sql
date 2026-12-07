-- Which machine runs a job, so a restarting backend only fails its own interrupted jobs (the database is shared).
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS worker TEXT;

-- "Load more" imports up to ~35 Riot calls per click, so it gets its own per-player cooldown.
ALTER TABLE players ADD COLUMN IF NOT EXISTS last_older_requested_at TIMESTAMPTZ;

-- When the Riot ID of a player was last read from Riot; the leaderboard re-reads names older than a week.
ALTER TABLE players ADD COLUMN IF NOT EXISTS name_checked_at TIMESTAMPTZ NOT NULL DEFAULT now();
