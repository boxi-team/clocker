-- Extra per-player stats for the role-based carry score (KAN-163).
-- Nullable: matches imported before this migration do not have them.
ALTER TABLE match_participants ADD COLUMN IF NOT EXISTS damage_to_turrets    INT; -- damageDealtToTurrets
ALTER TABLE match_participants ADD COLUMN IF NOT EXISTS damage_to_objectives INT; -- damageDealtToObjectives (dragon, baron, herald, turrets)
ALTER TABLE match_participants ADD COLUMN IF NOT EXISTS damage_taken         INT; -- totalDamageTaken
ALTER TABLE match_participants ADD COLUMN IF NOT EXISTS damage_mitigated     INT; -- damageSelfMitigated
ALTER TABLE match_participants ADD COLUMN IF NOT EXISTS wards_placed         INT; -- wardsPlaced
ALTER TABLE match_participants ADD COLUMN IF NOT EXISTS wards_killed         INT; -- wardsKilled
ALTER TABLE match_participants ADD COLUMN IF NOT EXISTS heal_shield_allies   INT; -- totalHealsOnTeammates + totalDamageShieldedOnTeammates
ALTER TABLE match_participants ADD COLUMN IF NOT EXISTS cc_time              INT; -- timeCCingOthers