-- Daily averages for the carry score (KAN-164): for each patch, tier and role, the distribution of every stat,
-- stored as its percentiles 1..99. Recomputed once a day by the crawler (job type 'baselines').
CREATE TABLE IF NOT EXISTS role_baselines (
                                              patch       TEXT NOT NULL,
                                              tier        TEXT NOT NULL,                -- tier bucket (iron..challenger, unranked) or 'all' for every tier together
                                              role        TEXT NOT NULL,                -- top, jungle, mid, adc, support
                                              stat        TEXT NOT NULL,                -- kda, dpm, cspm, ... (see the crawler's BASELINES_SQL)
                                              games       INT  NOT NULL,                -- how many player-games the percentiles come from
                                              percentiles DOUBLE PRECISION[] NOT NULL,  -- 99 values: percentiles[1] = p1 ... percentiles[99] = p99
                                              updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (patch, tier, role, stat)
    );

-- The crawler queue gets a third job type.
ALTER TABLE crawler_jobs DROP CONSTRAINT IF EXISTS crawler_jobs_type_check;
ALTER TABLE crawler_jobs ADD CONSTRAINT crawler_jobs_type_check CHECK (type IN ('matches', 'leaderboard', 'baselines'));