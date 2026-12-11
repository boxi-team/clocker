-- Raw per-minute game state for the live win-chance model (see boxi-winchance/schema/live_timeline.sql).
-- Source: Riot match-v5 timeline. Raw on purpose: features are computed in Python, so new ones never need a re-crawl.
-- Note: a table called match_timelines (raw JSON) already exists from V13, so the one-row-per-game table is
-- called match_timeline_meta here.

-- One row per match that has frames.
CREATE TABLE IF NOT EXISTS match_timeline_meta (
  match_id                 TEXT PRIMARY KEY REFERENCES matches(match_id) ON DELETE CASCADE,
  frame_interval_ms        INT      NOT NULL,           -- normally 60000
  frame_count              SMALLINT NOT NULL,
  ended_in_surrender       BOOLEAN,                     -- null = unknown (frames backfilled from an older match)
  ended_in_early_surrender BOOLEAN,
  ingested_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Timeline participant number (1-10) -> player.
CREATE TABLE IF NOT EXISTS match_timeline_participants (
  match_id       TEXT     NOT NULL REFERENCES matches(match_id) ON DELETE CASCADE,
  participant_id SMALLINT NOT NULL,
  puuid          TEXT     NOT NULL,
  team_id        SMALLINT NOT NULL,                     -- 100 blue, 200 red
  PRIMARY KEY (match_id, participant_id)
);

-- One row per player per frame (10 rows per minute). Cumulative as of timestamp_ms.
CREATE TABLE IF NOT EXISTS match_timeline_frames (
  match_id              TEXT     NOT NULL REFERENCES matches(match_id) ON DELETE CASCADE,
  frame                 SMALLINT NOT NULL,              -- 0, 1, 2 ... (= minute)
  participant_id        SMALLINT NOT NULL,
  timestamp_ms          INT      NOT NULL,
  total_gold            INT      NOT NULL,              -- TRAIN-ONLY: the live API hides enemy gold
  current_gold          INT      NOT NULL,              -- TRAIN-ONLY
  xp                    INT      NOT NULL,              -- TRAIN-ONLY
  level                 SMALLINT NOT NULL,
  minions_killed        SMALLINT NOT NULL,
  jungle_minions_killed SMALLINT NOT NULL,
  pos_x                 SMALLINT,
  pos_y                 SMALLINT,
  kills                 SMALLINT NOT NULL,              -- running totals rebuilt from events
  deaths                SMALLINT NOT NULL,
  assists               SMALLINT NOT NULL,
  items                 INT[]    NOT NULL,              -- inventory item ids (from purchase/sell/destroy/undo events)
  item_gold             INT      NOT NULL,              -- sum of full item costs (Data Dragon, latest synced patch)
  PRIMARY KEY (match_id, frame, participant_id)
);

-- Events that change the game: kills, objectives, buildings, plates, soul, feats, game end.
CREATE TABLE IF NOT EXISTS match_timeline_events (
  match_id     TEXT     NOT NULL REFERENCES matches(match_id) ON DELETE CASCADE,
  event_idx    SMALLINT NOT NULL,
  timestamp_ms INT      NOT NULL,
  type         TEXT     NOT NULL,   -- CHAMPION_KILL, ELITE_MONSTER_KILL, BUILDING_KILL, TURRET_PLATE_DESTROYED,
                                    -- DRAGON_SOUL_GIVEN, FEAT_UPDATE, GAME_END
  subtype      TEXT,                -- BARON_NASHOR, FIRE_DRAGON, ELDER_DRAGON, HORDE, RIFTHERALD, ATAKHAN,
                                    -- TOWER_BUILDING/OUTER_TURRET, INHIBITOR_BUILDING, soul name ...
  lane         TEXT,
  team_id      SMALLINT,            -- team that GAINED it. Riot's BUILDING_KILL / plate teamId is the team that LOST it
  killer_id    SMALLINT,            -- 0 = minion / tower / monster
  victim_id    SMALLINT,            -- CHAMPION_KILL only
  assist_ids   SMALLINT[],
  bounty       INT,
  pos_x        SMALLINT,
  pos_y        SMALLINT,
  PRIMARY KEY (match_id, event_idx)
);
CREATE INDEX IF NOT EXISTS match_timeline_events_type ON match_timeline_events (type);

-- The crawler queue gets a fourth job type: 'frames' (timelines for matches already stored).
ALTER TABLE crawler_jobs DROP CONSTRAINT IF EXISTS crawler_jobs_type_check;
ALTER TABLE crawler_jobs ADD CONSTRAINT crawler_jobs_type_check
  CHECK (type IN ('matches', 'leaderboard', 'baselines', 'frames'));
