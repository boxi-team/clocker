package com.lolstats.score;

import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Pure logic of the carry score (KAN-165, KAN-167): the stats of a player in a match, their percentile against a
 * baseline, and the weighted score per role. No database here, so it is unit tested directly.
 */
public final class CarryScore {
    private CarryScore() {}

    /** Stat weights per role, from the carry score document (KAN-162). Each role sums to 100. */
    public static final Map<String, Map<String, Integer>> WEIGHTS = Map.of(
            "top", ordered("kda", 10, "deaths_pm", 10, "kp", 10, "dpm", 15, "dmg_share", 10, "cspm", 15,
                    "gpm", 5, "turret_dpm", 15, "taken_share", 10),
            "jungle", ordered("kda", 10, "deaths_pm", 10, "kp", 20, "dpm", 10, "gpm", 10, "cspm", 5,
                    "vspm", 10, "objective_dpm", 20, "cc_pm", 5),
            "mid", ordered("kda", 10, "deaths_pm", 10, "kp", 15, "dpm", 20, "dmg_share", 15, "cspm", 15,
                    "gpm", 5, "vspm", 5, "turret_dpm", 5),
            "adc", ordered("kda", 10, "deaths_pm", 10, "kp", 10, "dpm", 20, "dmg_share", 15, "cspm", 20,
                    "gpm", 5, "turret_dpm", 10),
            "support", ordered("kda", 10, "deaths_pm", 10, "kp", 20, "vspm", 20, "wards_pm", 10,
                    "heal_shield_pm", 10, "cc_pm", 10, "taken_share", 5, "dpm", 5));

    /** Stats where less is better: their percentile is flipped (100 - p). */
    public static final Set<String> LOWER_IS_BETTER = Set.of("deaths_pm");

    private static Map<String, Integer> ordered(Object... kv) {
        Map<String, Integer> m = new LinkedHashMap<>();
        for (int i = 0; i < kv.length; i += 2) m.put((String) kv[i], (Integer) kv[i + 1]);
        return m;
    }

    /** One player of a match, with the columns of match_participants the score needs (null = not stored). */
    public record Player(String puuid, int teamId, String role, int kills, int deaths, int assists, int cs, int gold,
                         int damage, int visionScore, Integer damageToTurrets, Integer damageToObjectives,
                         Integer damageTaken, Integer damageMitigated, Integer wardsPlaced, Integer wardsKilled,
                         Integer healShieldAllies, Integer ccTime) {}

    /**
     * The 14 stats of every player of one match, keyed by puuid. Same formulas as the crawler's BASELINES_SQL,
     * so a value and its baseline are comparable. A stat whose columns are missing is left out.
     */
    public static Map<String, Map<String, Double>> statsOf(List<Player> players, int gameDurationSeconds) {
        double mins = gameDurationSeconds / 60.0;
        Map<Integer, Integer> teamKills = new HashMap<>();
        Map<Integer, Integer> teamDamage = new HashMap<>();
        Map<Integer, Integer> teamTaken = new HashMap<>();
        Map<Integer, Boolean> takenComplete = new HashMap<>();
        for (Player p : players) {
            teamKills.merge(p.teamId(), p.kills(), Integer::sum);
            teamDamage.merge(p.teamId(), p.damage(), Integer::sum);
            Integer taken = sum(p.damageTaken(), p.damageMitigated());
            teamTaken.merge(p.teamId(), taken == null ? 0 : taken, Integer::sum);
            takenComplete.merge(p.teamId(), taken != null, Boolean::logicalAnd);
        }

        Map<String, Map<String, Double>> out = new HashMap<>();
        for (Player p : players) {
            Map<String, Double> s = new LinkedHashMap<>();
            s.put("kda", (p.kills() + p.assists()) / (double) Math.max(p.deaths(), 1));
            s.put("deaths_pm", p.deaths() / mins);
            put(s, "kp", ratio(p.kills() + p.assists(), teamKills.get(p.teamId())));
            s.put("dpm", p.damage() / mins);
            put(s, "dmg_share", ratio(p.damage(), teamDamage.get(p.teamId())));
            s.put("cspm", p.cs() / mins);
            s.put("gpm", p.gold() / mins);
            s.put("vspm", p.visionScore() / mins);
            put(s, "turret_dpm", perMin(p.damageToTurrets(), mins));
            put(s, "objective_dpm", perMin(p.damageToObjectives(), mins));
            Integer taken = sum(p.damageTaken(), p.damageMitigated());
            put(s, "taken_share", taken == null || !takenComplete.get(p.teamId()) ? null
                    : ratio(taken, teamTaken.get(p.teamId())));
            put(s, "wards_pm", perMin(sum(p.wardsPlaced(), p.wardsKilled()), mins));
            put(s, "heal_shield_pm", perMin(p.healShieldAllies(), mins));
            put(s, "cc_pm", perMin(p.ccTime(), mins));
            out.put(p.puuid(), s);
        }
        return out;
    }

    private static Integer sum(Integer a, Integer b) {
        return a == null || b == null ? null : a + b;
    }

    private static Double perMin(Integer v, double mins) {
        return v == null ? null : v / mins;
    }

    private static Double ratio(int part, Integer total) {
        return total == null || total == 0 ? null : part / (double) total;
    }

    private static void put(Map<String, Double> m, String k, Double v) {
        if (v != null) m.put(k, v);
    }

    /**
     * Percentile 0..100 of {@code value} against the 99 thresholds p1..p99 of a baseline (KAN-165).
     * Ties count half: a value equal to many thresholds (for example 0 wards) lands in the middle of them.
     */
    public static double percentile(double value, double[] thresholds) {
        int below = 0;
        int equal = 0;
        for (double t : thresholds) {
            if (t < value) below++;
            else if (t == value) equal++;
        }
        return 100.0 * (below + equal / 2.0 + 0.5) / (thresholds.length + 1);
    }

    /** A stat's contribution to a score. */
    public record Part(String stat, double value, double percentile, int weight, String baseline) {}

    /** A carry score 0..100 and the stats it came from. Null score when no weighted stat had a baseline. */
    public record Result(Double score, List<Part> parts) {}

    /** Looks up the baseline (99 thresholds + a label of where it came from) of a stat, or null if there is none. */
    public interface BaselineLookup {
        Baseline find(String stat);
    }

    public record Baseline(double[] thresholds, String source) {}

    /**
     * Weighted average of the percentiles of a player's stats, with the weights of their role (KAN-167).
     * Stats without a value or a baseline are skipped and the remaining weights are scaled up, so old matches
     * without the newer columns still get a score from the stats they have.
     */
    public static Result score(String role, Map<String, Double> stats, BaselineLookup baselines) {
        Map<String, Integer> weights = role == null ? null : WEIGHTS.get(role); // Riot leaves the role empty sometimes
        if (weights == null) return new Result(null, List.of());
        List<Part> parts = new java.util.ArrayList<>();
        double sum = 0;
        int totalWeight = 0;
        for (Map.Entry<String, Integer> w : weights.entrySet()) {
            Double value = stats.get(w.getKey());
            if (value == null) continue;
            Baseline b = baselines.find(w.getKey());
            if (b == null) continue;
            double pct = percentile(value, b.thresholds());
            if (LOWER_IS_BETTER.contains(w.getKey())) pct = 100 - pct;
            pct = Math.round(pct * 10) / 10.0;
            parts.add(new Part(w.getKey(), Math.round(value * 1000) / 1000.0, pct, w.getValue(), b.source()));
            sum += pct * w.getValue();
            totalWeight += w.getValue();
        }
        if (totalWeight == 0) return new Result(null, parts);
        return new Result(Math.round(sum / totalWeight * 10) / 10.0, parts);
    }
}