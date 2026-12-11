-- Minute-by-minute game state from Riot match timelines, for the live win-chance model.
-- Written by the crawler for every match whose timeline it downloads (TIMELINE_SAMPLE_RATE), and by the
-- 'frames' job, which fetches timelines for matches already stored.

-- One row per match, per minute, per team. Counters are totals since the start of the game.
CREATE TABLE IF NOT EXISTS match_frames (
  match_id      TEXT NOT NULL REFERENCES matches(match_id) ON DELETE CASCADE,
  minute        INT  NOT NULL,   -- frame index: 0, 1, 2 ... (Riot takes one frame per minute; the last one is the game end)
  team_id       INT  NOT NULL,   -- 100 blue, 200 red
  ts_ms         INT  NOT NULL,   -- exact frame time in ms
  gold          INT  NOT NULL,   -- total gold earned by the team's 5 players
  xp            INT  NOT NULL,
  cs            INT  NOT NULL,   -- minions + jungle monsters
  levels        INT  NOT NULL,   -- sum of champion levels
  damage        INT  NOT NULL,   -- damage done to champions
  gold_by_role  INT[] NOT NULL,  -- [top, jungle, mid, adc, support]; 0 when the role is unknown
  level_by_role INT[] NOT NULL,  -- same order
  kills         INT  NOT NULL,   -- champion kills (executes count for the other team)
  towers        INT  NOT NULL,   -- enemy towers destroyed
  plates        INT  NOT NULL,   -- enemy turret plates taken
  inhibitors    INT  NOT NULL,   -- enemy inhibitors destroyed
  dragons       INT  NOT NULL,   -- elemental dragons (elder not included)
  elders        INT  NOT NULL,
  heralds       INT  NOT NULL,
  grubs         INT  NOT NULL,   -- void grubs
  barons        INT  NOT NULL,
  atakhans      INT  NOT NULL,
  PRIMARY KEY (match_id, minute, team_id)
);

-- The events behind the counters, with their exact time: needed for things a per-minute total cannot show,
-- such as how many players are dead right now or whether baron buff is still active.
CREATE TABLE IF NOT EXISTS match_events (
  match_id     TEXT NOT NULL REFERENCES matches(match_id) ON DELETE CASCADE,
  seq          INT  NOT NULL,   -- order in the game
  ts_ms        INT  NOT NULL,
  type         TEXT NOT NULL CHECK (type IN ('kill', 'tower', 'inhibitor', 'plate', 'dragon', 'elder', 'herald',
                                             'grubs', 'baron', 'atakhan')),
  team_id      INT  NOT NULL,   -- the team that got it (killer's team; for buildings, the team that destroyed it)
  victim_level INT,             -- kills only: the victim's level at the previous frame (respawn time grows with level)
  PRIMARY KEY (match_id, seq)
);

-- The crawler queue gets a fourth job type: 'frames' (timelines for matches already stored).
ALTER TABLE crawler_jobs DROP CONSTRAINT IF EXISTS crawler_jobs_type_check;
ALTER TABLE crawler_jobs ADD CONSTRAINT crawler_jobs_type_check
  CHECK (type IN ('matches', 'leaderboard', 'baselines', 'frames'));
