package com.lolstats.score;

import static com.lolstats.common.Api.obj;

import com.lolstats.common.Db;
import com.lolstats.query.PatchDiffService;
import com.lolstats.score.CarryScore.Baseline;
import com.lolstats.score.CarryScore.Player;
import com.lolstats.score.CarryScore.Result;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.stereotype.Service;

/**
 * Carry score of every player of a match (KAN-165..167), against the daily averages in role_baselines.
 * Two scores per player: rank relative (players of the match's tier) and all relative (every tier). The place in
 * the match (1 = MVP) uses the all relative score, so the 10 players are measured with the same ruler.
 */
@Service
public class CarryScoreService {
    /** A baseline is used when it comes from at least this many player-games... */
    static final int MIN_GAMES = 200;
    /** ...otherwise the first one with at least this many, so a new patch still gets scores (KAN-166). */
    static final int MIN_GAMES_FLOOR = 30;
    static final List<String> TIERS = List.of("iron", "bronze", "silver", "gold", "platinum", "emerald", "diamond",
            "master", "grandmaster", "challenger");
    private static final long CACHE_MS = 10 * 60_000L;

    record Row(int games, double[] thresholds) {}

    private record Loaded(long at, Map<String, Row> rows) {}

    private final Db db;
    private final Map<String, Loaded> byPatch = new ConcurrentHashMap<>();
    private volatile Loaded patchList;

    public CarryScoreService(Db db) {
        this.db = db;
    }

    // ---------- baselines (cached 10 minutes; the crawler rewrites them once a day) ----------

    /** Baselines of one patch, keyed "tier|role|stat". */
    private Map<String, Row> baselines(String patch) {
        Loaded l = byPatch.get(patch);
        if (l != null && System.currentTimeMillis() - l.at() < CACHE_MS) return l.rows();
        Map<String, Row> rows = new HashMap<>();
        for (Map<String, Object> r : db.rows(
                "SELECT tier, role, stat, games, percentiles FROM role_baselines WHERE patch = ?", patch)) {
            List<Object> p = Db.list(r, "percentiles");
            double[] t = new double[p.size()];
            for (int i = 0; i < t.length; i++) t[i] = ((Number) p.get(i)).doubleValue();
            rows.put(Db.s(r, "tier") + "|" + Db.s(r, "role") + "|" + Db.s(r, "stat"), new Row(Db.i(r, "games"), t));
        }
        byPatch.put(patch, new Loaded(System.currentTimeMillis(), rows));
        return rows;
    }

    /** The newest patch with baselines that is older than {@code patch}, or null. */
    private String previousPatch(String patch) {
        Loaded l = patchList;
        if (l == null || System.currentTimeMillis() - l.at() >= CACHE_MS) {
            Map<String, Row> patches = new HashMap<>();
            for (Map<String, Object> r : db.rows("SELECT DISTINCT patch FROM role_baselines")) {
                patches.put(Db.s(r, "patch"), null);
            }
            l = new Loaded(System.currentTimeMillis(), patches);
            patchList = l;
        }
        return l.rows().keySet().stream()
                .filter(p -> PatchDiffService.compareVersions(p, patch) < 0)
                .max(PatchDiffService::compareVersions)
                .orElse(null);
    }

    // ---------- fallback (KAN-166) ----------

    /**
     * Where to look for a rank relative baseline, best first: the match's tier, the tiers next to it, the same tier
     * on the previous patch, then every tier. Each entry is {patch, tier}.
     */
    static List<String[]> rankCandidates(String patch, String previousPatch, String tier) {
        List<String[]> out = new ArrayList<>();
        int i = TIERS.indexOf(tier);
        if (i >= 0) {
            out.add(new String[]{patch, tier});
            if (i > 0) out.add(new String[]{patch, TIERS.get(i - 1)});
            if (i < TIERS.size() - 1) out.add(new String[]{patch, TIERS.get(i + 1)});
            if (previousPatch != null) out.add(new String[]{previousPatch, tier});
        }
        out.addAll(allCandidates(patch, previousPatch));
        return out;
    }

    /** Where to look for an all relative baseline: every tier of this patch, then of the previous one. */
    static List<String[]> allCandidates(String patch, String previousPatch) {
        List<String[]> out = new ArrayList<>();
        out.add(new String[]{patch, "all"});
        if (previousPatch != null) out.add(new String[]{previousPatch, "all"});
        return out;
    }

    /** First candidate with MIN_GAMES, else the first with MIN_GAMES_FLOOR, else null. */
    static Baseline pick(List<String[]> candidates, String role, String stat, Map<String, Map<String, Row>> byPatch) {
        for (int min : new int[]{MIN_GAMES, MIN_GAMES_FLOOR}) {
            for (String[] c : candidates) {
                Map<String, Row> rows = byPatch.get(c[0]);
                Row row = rows == null ? null : rows.get(c[1] + "|" + role + "|" + stat);
                if (row != null && row.games() >= min) return new Baseline(row.thresholds(), c[0] + "/" + c[1]);
            }
        }
        return null;
    }

    // ---------- scores ----------

    /** Carry scores of the 10 players of a stored match, in the order of match_participants; empty if unknown. */
    public List<Map<String, Object>> scoreMatch(String matchId) {
        return scoreMatches(List.of(matchId)).getOrDefault(matchId, List.of());
    }

    /** Carry scores of several stored matches, read with one query, keyed by match id. */
    public Map<String, List<Map<String, Object>>> scoreMatches(Collection<String> matchIds) {
        Map<String, List<Map<String, Object>>> byMatch = new LinkedHashMap<>();
        if (matchIds.isEmpty()) return byMatch;
        for (Map<String, Object> r : db.rows("SELECT * FROM match_participants WHERE match_id = ANY(?::text[])",
                Db.textArray(matchIds))) {
            byMatch.computeIfAbsent(Db.s(r, "match_id"), k -> new ArrayList<>()).add(r);
        }
        Map<String, List<Map<String, Object>>> out = new LinkedHashMap<>();
        byMatch.forEach((id, rows) -> out.put(id, scoreRows(rows)));
        return out;
    }

    private List<Map<String, Object>> scoreRows(List<Map<String, Object>> rows) {
        String patch = Db.s(rows.get(0), "patch");
        String tier = Db.s(rows.get(0), "tier_bucket");
        String previous = previousPatch(patch);
        Map<String, Map<String, Row>> loaded = new HashMap<>();
        loaded.put(patch, baselines(patch));
        if (previous != null) loaded.put(previous, baselines(previous));

        List<Player> players = new ArrayList<>();
        for (Map<String, Object> r : rows) players.add(playerOf(r));
        Map<String, Map<String, Double>> stats = CarryScore.statsOf(players, Db.i(rows.get(0), "game_duration"));
        List<String[]> rankCands = rankCandidates(patch, previous, tier);
        List<String[]> allCands = allCandidates(patch, previous);

        List<Map<String, Object>> out = new ArrayList<>();
        Map<String, Double> allScores = new HashMap<>();
        for (Player p : players) {
            Map<String, Double> s = stats.get(p.puuid());
            Result rank = CarryScore.score(p.role(), s, stat -> pick(rankCands, p.role(), stat, loaded));
            Result all = CarryScore.score(p.role(), s, stat -> pick(allCands, p.role(), stat, loaded));
            allScores.put(p.puuid(), all.score());
            Map<String, Object> m = obj("puuid", p.puuid(), "teamId", p.teamId(), "role", p.role(),
                    "carryScore", rank.score(), "carryScoreAll", all.score(), "breakdown", breakdown(rank));
            out.add(m);
        }
        // Place in the match by the all relative score; players without a score come last.
        List<String> order = new ArrayList<>(allScores.keySet());
        order.sort(Comparator.comparing((String id) -> allScores.get(id), Comparator.nullsFirst(Double::compare))
                .reversed());
        for (Map<String, Object> m : out) {
            Double score = allScores.get((String) m.get("puuid"));
            int place = order.indexOf((String) m.get("puuid")) + 1;
            m.put("place", score == null ? null : place);
            m.put("mvp", score != null && place == 1);
        }
        return out;
    }

    /**
     * A player's carry score over their last {@code count} matches of the given queues (KAN-168): the average
     * (rank and all relative), the number of MVPs, the average per role and the score of each match, newest first.
     */
    public Map<String, Object> playerSummary(String puuid, List<Integer> queueIds, int count) {
        List<String> ids = new ArrayList<>();
        for (Map<String, Object> r : db.rows("SELECT match_id FROM match_participants "
                        + "WHERE puuid = ? AND queue_id = ANY(?::int[]) ORDER BY game_creation DESC LIMIT ?",
                puuid, Db.intArray(queueIds), count)) {
            ids.add(Db.s(r, "match_id"));
        }
        Map<String, List<Map<String, Object>>> scores = scoreMatches(ids);
        List<Map<String, Object>> mine = new ArrayList<>();
        for (String id : ids) {
            for (Map<String, Object> m : scores.getOrDefault(id, List.of())) {
                if (!puuid.equals(m.get("puuid"))) continue;
                mine.add(obj("matchId", id, "role", m.get("role"), "carryScore", m.get("carryScore"),
                        "carryScoreAll", m.get("carryScoreAll"), "place", m.get("place"), "mvp", m.get("mvp")));
            }
        }
        return summarize(mine);
    }

    /** Averages of a list of per-match scores (each with role, carryScore, carryScoreAll, mvp); null when none. */
    static Map<String, Object> summarize(List<Map<String, Object>> matches) {
        List<Map<String, Object>> scored = matches.stream().filter(m -> m.get("carryScore") != null).toList();
        Map<String, List<Map<String, Object>>> byRole = new LinkedHashMap<>();
        for (Map<String, Object> m : scored) {
            byRole.computeIfAbsent(String.valueOf(m.get("role")), k -> new ArrayList<>()).add(m);
        }
        Map<String, Object> roles = new LinkedHashMap<>();
        byRole.forEach((role, list) -> roles.put(role, obj("games", list.size(),
                "carryScore", average(list, "carryScore"), "carryScoreAll", average(list, "carryScoreAll"))));
        return obj(
                "games", scored.size(),
                "carryScore", average(scored, "carryScore"),
                "carryScoreAll", average(scored, "carryScoreAll"),
                "mvps", scored.stream().filter(m -> Boolean.TRUE.equals(m.get("mvp"))).count(),
                "byRole", roles,
                "matches", matches);
    }

    private static Double average(List<Map<String, Object>> list, String key) {
        double sum = 0;
        int n = 0;
        for (Map<String, Object> m : list) {
            Object v = m.get(key);
            if (v == null) continue;
            sum += ((Number) v).doubleValue();
            n++;
        }
        return n == 0 ? null : Math.round(sum / n * 10) / 10.0;
    }

    private static List<Object> breakdown(Result r) {
        List<Object> out = new ArrayList<>();
        for (CarryScore.Part part : r.parts()) {
            out.add(obj("stat", part.stat(), "value", part.value(), "percentile", part.percentile(),
                    "weight", part.weight(), "baseline", part.baseline()));
        }
        return out;
    }

    private static Integer intOrNull(Map<String, Object> r, String k) {
        Object v = r.get(k);
        return v == null ? null : ((Number) v).intValue();
    }

    static Player playerOf(Map<String, Object> r) {
        return new Player(Db.s(r, "puuid"), Db.i(r, "team_id"), Db.s(r, "role"), Db.i(r, "kills"), Db.i(r, "deaths"),
                Db.i(r, "assists"), Db.i(r, "cs"), Db.i(r, "gold"), Db.i(r, "damage"), Db.i(r, "vision_score"),
                intOrNull(r, "damage_to_turrets"), intOrNull(r, "damage_to_objectives"), intOrNull(r, "damage_taken"),
                intOrNull(r, "damage_mitigated"), intOrNull(r, "wards_placed"), intOrNull(r, "wards_killed"),
                intOrNull(r, "heal_shield_allies"), intOrNull(r, "cc_time"));
    }
}