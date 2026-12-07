-- Search-as-you-type on Riot names (GET /v1/players/search): lower(game_name) LIKE 'dac%' within one region.
-- text_pattern_ops lets the btree serve LIKE prefixes regardless of the database collation.
CREATE INDEX IF NOT EXISTS players_name_prefix_idx
  ON players (region, lower(game_name) text_pattern_ops);
