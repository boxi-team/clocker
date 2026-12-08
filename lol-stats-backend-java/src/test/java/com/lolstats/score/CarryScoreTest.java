package com.lolstats.score;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.lolstats.score.CarryScore.Baseline;
import com.lolstats.score.CarryScore.Player;
import com.lolstats.score.CarryScore.Result;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

/** Pure-logic tests of the carry score; no database needed. */
class CarryScoreTest {

    /** 99 thresholds 1, 2, ..., 99: the percentile of a value is about the value itself. */
    private static double[] oneToNinetyNine() {
        double[] t = new double[99];
        for (int i = 0; i < 99; i++) t[i] = i + 1;
        return t;
    }

    @Test
    void everyRoleWeightsSumTo100() {
        CarryScore.WEIGHTS.forEach((role, w) ->
                assertEquals(100, w.values().stream().mapToInt(Integer::intValue).sum(), role));
    }

    @Test
    void percentileOfAValue() {
        double[] t = oneToNinetyNine();
        assertEquals(50.0, CarryScore.percentile(50, t), 0.01);
        assertTrue(CarryScore.percentile(0, t) < 1);     // below everyone
        assertTrue(CarryScore.percentile(500, t) > 99);  // above everyone
    }

    @Test
    void tiesLandInTheMiddle() {
        double[] zeros = new double[99]; // a stat most players have 0 of, e.g. wards for a top laner
        assertEquals(50.0, CarryScore.percentile(0, zeros), 0.01);
    }

    @Test
    void statsUseTeamTotalsAndSkipMissingColumns() {
        Player a = new Player("a", 100, "mid", 6, 2, 4, 300, 15000, 30000, 30, 2000, null, null, null, null, null, null, null);
        Player b = new Player("b", 100, "top", 4, 3, 2, 250, 12000, 10000, 20, null, null, null, null, null, null, null, null);
        Map<String, Map<String, Double>> s = CarryScore.statsOf(List.of(a, b), 1800); // 30 minutes
        assertEquals(5.0, s.get("a").get("kda"), 1e-9);          // (6 + 4) / 2
        assertEquals(1.0, s.get("a").get("kp"), 1e-9);           // (6 + 4) / 10 team kills
        assertEquals(0.75, s.get("a").get("dmg_share"), 1e-9);   // 30000 / 40000
        assertEquals(1000.0, s.get("a").get("dpm"), 1e-9);
        assertNull(s.get("b").get("turret_dpm"));                // not stored for this player
        assertNull(s.get("a").get("taken_share"));               // damage taken not stored
    }

    @Test
    void scoreIsTheWeightedAverageOfPercentiles() {
        Baseline b = new Baseline(oneToNinetyNine(), "16.23/silver");
        // Every stat at 80 -> every percentile ~80 (deaths flipped to ~20).
        Map<String, Double> stats = Map.of("kda", 80.0, "deaths_pm", 80.0, "kp", 80.0, "dpm", 80.0,
                "dmg_share", 80.0, "cspm", 80.0, "gpm", 80.0, "vspm", 80.0, "turret_dpm", 80.0);
        Result r = CarryScore.score("mid", stats, stat -> b);
        // mid: deaths weighs 10 of 100 -> 0.9 * 80 + 0.1 * 20 = 74
        assertEquals(74.0, r.score(), 0.2);
        assertEquals(9, r.parts().size());
    }

    @Test
    void missingStatsAreLeftOutAndTheRestScaledUp() {
        Baseline b = new Baseline(oneToNinetyNine(), "16.23/all");
        Result r = CarryScore.score("adc", Map.of("dpm", 90.0), stat -> b); // only one stat known
        assertEquals(90.0, r.score(), 0.2);
        assertNull(CarryScore.score("adc", Map.of(), stat -> b).score());
        assertNull(CarryScore.score(null, Map.of("dpm", 90.0), stat -> b).score());
    }

    @Test
    void fallbackPrefersTheMatchTierThenNeighboursThenAll() {
        double[] t = oneToNinetyNine();
        Map<String, Map<String, CarryScoreService.Row>> rows = Map.of("16.23", Map.of(
                "gold|mid|dpm", new CarryScoreService.Row(50, t),        // too few games
                "silver|mid|dpm", new CarryScoreService.Row(400, t),
                "all|mid|dpm", new CarryScoreService.Row(5000, t)));
        List<String[]> cands = CarryScoreService.rankCandidates("16.23", "16.22", "gold");
        assertEquals("16.23/silver", CarryScoreService.pick(cands, "mid", "dpm", rows).source());
        assertEquals("16.23/all", CarryScoreService.pick(
                CarryScoreService.allCandidates("16.23", null), "mid", "dpm", rows).source());
        // Unranked matches have no tier baseline: straight to all.
        assertEquals("16.23/all", CarryScoreService.pick(
                CarryScoreService.rankCandidates("16.23", null, "unranked"), "mid", "dpm", rows).source());
        assertNull(CarryScoreService.pick(cands, "mid", "cspm", rows));
    }

    @Test
    void playerSummaryAveragesScoredMatches() {
        List<Map<String, Object>> matches = List.of(
                matchScore("mid", 80.0, 70.0, true),
                matchScore("mid", 60.0, 50.0, false),
                matchScore("support", 40.0, 30.0, false),
                matchScore(null, null, null, false)); // no role: not counted
        Map<String, Object> s = CarryScoreService.summarize(matches);
        assertEquals(3, s.get("games"));
        assertEquals(60.0, (Double) s.get("carryScore"), 1e-9);
        assertEquals(50.0, (Double) s.get("carryScoreAll"), 1e-9);
        assertEquals(1L, s.get("mvps"));
        @SuppressWarnings("unchecked")
        Map<String, Map<String, Object>> byRole = (Map<String, Map<String, Object>>) s.get("byRole");
        assertEquals(70.0, (Double) byRole.get("mid").get("carryScore"), 1e-9);
        assertEquals(1, byRole.get("support").get("games"));
        assertEquals(4, ((List<?>) s.get("matches")).size());
        assertNull(CarryScoreService.summarize(List.of()).get("carryScore"));
    }

    private static Map<String, Object> matchScore(String role, Double score, Double all, boolean mvp) {
        Map<String, Object> m = new java.util.HashMap<>();
        m.put("role", role);
        m.put("carryScore", score);
        m.put("carryScoreAll", all);
        m.put("mvp", mvp);
        return m;
    }
}