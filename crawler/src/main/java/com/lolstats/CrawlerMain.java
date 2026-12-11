package com.lolstats;/*
 * ============================================================================
 *  LOL STATS — Standalone Crawl Runner (un singur fișier)
 * ============================================================================
 *  Descarcă meciuri ranked din Riot API și le bagă direct în baza de date
 *  PostgreSQL (Supabase). Nu depinde de Spring Boot.
 *
 *  COMPILARE:
 *    javac -cp postgresql-42.7.8.jar;jackson-core-2.19.2.jar;jackson-databind-2.19.2.jar;jackson-annotations-2.19.2.jar CrawlerMain.java
 *
 *  RULARE:
 *    java -cp .;postgresql-42.7.8.jar;jackson-core-2.19.2.jar;jackson-databind-2.19.2.jar;jackson-annotations-2.19.2.jar CrawlerMain
 *
 *  SAU cu jar-urile din gradle cache (copy-paste direct):
 *    java -cp ".;C:\Users\Domsa\.gradle\caches\modules-2\files-2.1\org.postgresql\postgresql\42.7.8\*\postgresql-42.7.8.jar;C:\Users\Domsa\.gradle\caches\modules-2\files-2.1\com.fasterxml.jackson.core\jackson-databind\2.19.2\*\jackson-databind-2.19.2.jar;C:\Users\Domsa\.gradle\caches\modules-2\files-2.1\com.fasterxml.jackson.core\jackson-core\2.19.2\*\jackson-core-2.19.2.jar;C:\Users\Domsa\.gradle\caches\modules-2\files-2.1\com.fasterxml.jackson.core\jackson-annotations\2.19.2\*\jackson-annotations-2.19.2.jar" CrawlerMain
 *
 *  VARIABILE DE MEDIU (sau le hardcodezi mai jos):
 *    DB_URL        jdbc:postgresql://<HOST>:6543/postgres?sslmode=require&prepareThreshold=0
 *    DB_USER       <user>
 *    DB_PASSWORD   <password>
 *    RIOT_API_KEY  RGAPI-xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
 *    CRAWL_QUOTAS  eun1:250,euw1:250,na1:200,kr:200,oc1:100  (meciuri pe tier, pe platformă)
 *    LEADERBOARD_REGIONS eun1,euw1   LEADERBOARD_SIZE 50   LEADERBOARD_TIME 23:30
 *
 *  COADA: tabela crawler_jobs (migrarea V10 a backend-ului). Crawler-ul rulează mereu și ia câte un job:
 *    - matches     un tier pe toate platformele din CRAWL_QUOTAS (prioritate 0). Când nu mai e niciunul
 *                  activ, pune în coadă o rundă nouă: un job per tier.
 *    - leaderboard top LEADERBOARD_SIZE jucători per tier pentru o regiune (prioritate 10), pus în coadă
 *                  zilnic la LEADERBOARD_TIME (ora României): rulează imediat ce se termină tier-ul curent.
 *
 *  THREAD-URI: într-un job de meciuri, câte unul pe fiecare host regional (europe, americas, asia, sea).
 *  Riot limitează separat fiecare host, deci thread-urile nu se încurcă între ele.
 * ============================================================================
 */

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

import java.io.*;
import java.net.*;
import java.net.http.*;
import java.nio.charset.StandardCharsets;
import java.sql.*;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalTime;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ThreadLocalRandom;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import java.util.stream.Collectors;

public class CrawlerMain {

    static String DB_URL        = env("DB_URL",      "jdbc:postgresql://localhost:5432/lolstats");
    static String DB_USER       = env("DB_USER",     "postgres");
    static String DB_PASSWORD   = env("DB_PASSWORD", "");
    static String RIOT_API_KEY  = env("RIOT_API_KEY","");
    static String PATCH_LATEST  = env("PATCH_LATEST_FALLBACK","");
    // Meciuri pe tier, pe platformă. Suma = totalul pe tier (1000).
    static String QUOTAS        = env("CRAWL_QUOTAS", "eun1:250,euw1:250,na1:200,kr:200,oc1:100");

    static int     PAGES_PER_DIVISION    = Integer.parseInt(env("CRAWL_PAGES", "2"));
    static int     MATCHES_PER_PLAYER    = Integer.parseInt(env("CRAWL_MATCHES_PER_PLAYER", "10"));
    static double  TIMELINE_SAMPLE_RATE  = Double.parseDouble(env("TIMELINE_SAMPLE_RATE", "0.25"));
    // shortcut: fereastra implicită e 14 zile (cât ține un patch), nu data reală a patch-ului;
    // setează CRAWL_START_TIME (epoch secunde) dacă vrei exact începutul patch-ului.
    static long    START_TIME            = Long.parseLong(env("CRAWL_START_TIME",
            String.valueOf(Instant.now().minus(Duration.ofDays(14)).getEpochSecond())));

    static final List<String> ALL_TIERS = List.of(
            "iron","bronze","silver","gold","platinum","emerald","diamond",
            "master","grandmaster","challenger");
    // Tier-uri de crawlat pentru meciuri (toate by default). Pune doar ce vrei, ex: List.of("silver","gold")
    static List<String> TIERS = ALL_TIERS;

    // Leaderboard: regiunile, câți jucători per tier și ora zilnică (ora României) la care intră în coadă.
    static String LEADERBOARD_REGIONS = env("LEADERBOARD_REGIONS", "eun1,euw1");
    static int    LEADERBOARD_SIZE    = Integer.parseInt(env("LEADERBOARD_SIZE", "50"));
    static String LEADERBOARD_TIME    = env("LEADERBOARD_TIME", "23:30");
    static String BASELINES_TIME      = env("BASELINES_TIME", "04:00");
    static final ZoneId ZONE = ZoneId.of("Europe/Bucharest");
    static final String WORKER = hostName();

    static final Set<String> APEX = Set.of("master","grandmaster","challenger");
    static final String[] DIVISIONS = {"I", "II", "III", "IV"};

    // Rate limits Riot (dev key defaults)
    static final int[][] RATE_LIMITS = {{20, 1000}, {100, 120_000}};

    // =====================================================================
    //  MAIN
    // =====================================================================
    public static void main(String[] args) throws Exception {
        System.setProperty("java.net.preferIPv4Stack", "true");

        // Încarcă .env dacă există
        loadDotEnv();

        try {
            PATCH_LATEST = getCurrentPatch();
        } catch (Exception e) {
            if(!PATCH_LATEST.isBlank()){
                log("Current patch (fallback): %s", PATCH_LATEST);
            } else {
                throw new RuntimeException("Cannot determine latest patch.");
            }
        }

        if (RIOT_API_KEY.isEmpty()) {
            System.err.println("❌ RIOT_API_KEY nu este setat! Pune-l în .env sau ca variabilă de mediu.");
            System.exit(1);
        }

        Map<String, Integer> quotas = parseQuotas(QUOTAS);
        Map<String, List<String>> byRoute = byRoute(quotas.keySet());
        List<String> lbRegions = parseRegions(LEADERBOARD_REGIONS);
        LocalTime lbAt = LocalTime.parse(LEADERBOARD_TIME);

        log("🚀 Pornire Standalone Crawler (worker %s)", WORKER);
        log("   Cote/tier: %s | Thread-uri: %s | Tiers: %s", quotas, byRoute, TIERS);
        log("   Leaderboard: %s, top %d, zilnic la %s (%s)", lbRegions, LEADERBOARD_SIZE, lbAt, ZONE);
        log("   DB: %s", DB_URL.replaceAll("password=[^&]*", "password=***"));

        // Joburile rămase "running" după un restart reîncep de la zero.
        int requeued = withDb(c -> update(c,
                "UPDATE crawler_jobs SET status = 'queued', started_at = NULL, worker = NULL "
                        + "WHERE status = 'running' AND (worker = ? OR started_at < now() - interval '3 days')", WORKER));
        if (requeued > 0) log("↩ %d joburi întrerupte puse înapoi în coadă", requeued);

        // the match_timeline_* tables come from the backend's migration V14; until the backend has run it, frames are skipped
        // (otherwise the insert would fail and take the whole match with it).
        FRAMES_ENABLED = withDb(c -> exists(c,
                "SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'match_timeline_frames'"));
        log("   Frames (live win-chance data): %s, timeline sample rate %.2f",
                FRAMES_ENABLED ? "on" : "OFF, start the backend once to create the match_timeline tables (V14)", TIMELINE_SAMPLE_RATE);

        // Planificatorul pune joburi în coadă; bucla de mai jos le rulează, câte unul (aceeași cheie Riot).
        ScheduledExecutorService scheduler = Executors.newSingleThreadScheduledExecutor(r -> {
            Thread t = new Thread(r, "scheduler");
            t.setDaemon(true);
            return t;
        });
        scheduler.scheduleWithFixedDelay(() -> {
            try {
                schedule(lbRegions, lbAt);
            } catch (Exception e) {
                log("⚠ planificator: %s", e);
            }
        }, 0, 30, TimeUnit.SECONDS);

        for (;;) {
            Job job = withDb(CrawlerMain::claim);
            if (job == null) {
                Thread.sleep(5_000);
                continue;
            }
            log("▶ job %s %s %s (prioritate %d)", job.id(), job.type(), job.payload(), job.priority());
            try {
                JsonNode result = run(job, quotas, byRoute);
                withDb(c -> update(c, "UPDATE crawler_jobs SET status = 'succeeded', result = ?::jsonb, "
                        + "finished_at = now() WHERE id = ?::uuid", OM.writeValueAsString(result), job.id()));
                log("✅ job %s %s terminat: %s", job.type(), job.payload(), result);
            } catch (Exception e) {
                log("❌ job %s %s eșuat: %s", job.type(), job.payload(), e);
                withDb(c -> update(c, "UPDATE crawler_jobs SET status = 'failed', error = ?, finished_at = now() "
                        + "WHERE id = ?::uuid", String.valueOf(e), job.id()));
                // O cheie expirată ar face fiecare job să cadă imediat: nu le consumăm pe toate într-o secundă.
                Thread.sleep(60_000);
            }
        }
    }

    /** Grupează platformele pe host regional: un thread per host (europe, americas, asia, sea). */
    static Map<String, List<String>> byRoute(Collection<String> platforms) {
        Map<String, List<String>> out = new LinkedHashMap<>();
        for (String platform : platforms) {
            String route = ROUTING.get(platform);
            if (route == null) throw new IllegalArgumentException("Regiune necunoscută: " + platform);
            out.computeIfAbsent(route, r -> new ArrayList<>()).add(platform);
        }
        return out;
    }

    /** "eun1, EUW1" -> [eun1, euw1]; fiecare regiune trebuie să aibă rută. */
    static List<String> parseRegions(String spec) {
        List<String> out = new ArrayList<>();
        for (String part : spec.split(",")) {
            String r = part.trim().toLowerCase();
            if (r.isEmpty()) continue;
            if (!ROUTING.containsKey(r)) throw new IllegalArgumentException("Regiune necunoscută în LEADERBOARD_REGIONS: " + r);
            out.add(r);
        }
        return out;
    }

    // =====================================================================
    //  COADA (tabela crawler_jobs, creată de migrarea V10 a backend-ului)
    // =====================================================================
    // Leaderboard-ul trece înaintea meciurilor: e luat imediat ce se termină tier-ul care rulează.
    static final int PRIORITY_MATCHES = 0;
    static final int PRIORITY_LEADERBOARD = 10;
    static final int PRIORITY_BASELINES = 5;

    record Job(String id, String type, JsonNode payload, int priority) {}

    interface Progress { void update(int done, int total); }

    interface SqlFn<T> { T apply(Connection c) throws Exception; }

    /** O conexiune scurtă (autocommit) per operație pe coadă: crawler-ul rulează zile, o conexiune ținută deschisă ar fi închisă de server. */
    static <T> T withDb(SqlFn<T> fn) throws Exception {
        try (Connection c = DriverManager.getConnection(DB_URL, DB_USER, DB_PASSWORD)) {
            return fn.apply(c);
        }
    }

    static int update(Connection c, String sql, Object... args) throws SQLException {
        try (PreparedStatement ps = c.prepareStatement(sql)) {
            for (int i = 0; i < args.length; i++) ps.setObject(i + 1, args[i]);
            return ps.executeUpdate();
        }
    }

    static boolean exists(Connection c, String sql, Object... args) throws SQLException {
        try (PreparedStatement ps = c.prepareStatement(sql)) {
            for (int i = 0; i < args.length; i++) ps.setObject(i + 1, args[i]);
            return ps.executeQuery().next();
        }
    }

    /** Pune un job în coadă; nimic dacă un job activ are deja aceeași cheie. */
    static boolean enqueue(Connection c, String type, JsonNode payload, String dedupeKey, int priority) throws SQLException {
        return update(c, "INSERT INTO crawler_jobs (type, payload, dedupe_key, priority) VALUES (?, ?::jsonb, ?, ?) "
                + "ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL AND status IN ('queued','running') DO NOTHING",
                type, payload.toString(), dedupeKey, priority) > 0;
    }

    static Job claim(Connection c) throws Exception {
        try (PreparedStatement ps = c.prepareStatement(
                "UPDATE crawler_jobs SET status = 'running', started_at = now(), worker = ? "
                        + "WHERE id = (SELECT id FROM crawler_jobs WHERE status = 'queued' "
                        + "ORDER BY priority DESC, created_at LIMIT 1 FOR UPDATE SKIP LOCKED) "
                        + "RETURNING id, type, payload::text, priority")) {
            ps.setString(1, WORKER);
            ResultSet rs = ps.executeQuery();
            if (!rs.next()) return null;
            return new Job(rs.getString(1), rs.getString(2), OM.readTree(rs.getString(3)), rs.getInt(4));
        }
    }

    static Progress progressOf(Job job) {
        return (done, total) -> {
            try {
                withDb(c -> update(c, "UPDATE crawler_jobs SET progress_done = ?, progress_total = ? WHERE id = ?::uuid",
                        done, total, job.id()));
            } catch (Exception e) {
                log("⚠ progres nesalvat: %s", e); // progresul e doar informativ
            }
        };
    }

    /**
     * Rulat la 30 s: pune în coadă leaderboard-ul zilnic (o dată după fiecare ora LEADERBOARD_TIME, și după
     * un restart care a ratat-o) și, când nu mai e niciun job de meciuri activ, o nouă rundă: un job per tier.
     */
    static void schedule(List<String> lbRegions, LocalTime lbAt) throws Exception {
        Instant slot = lastSlot(ZonedDateTime.now(ZONE), lbAt);
        withDb(c -> {
            for (String region : lbRegions) {
                boolean done = exists(c, "SELECT 1 FROM crawler_jobs WHERE type = 'leaderboard' "
                        + "AND payload->>'region' = ? AND created_at >= ?", region, Timestamp.from(slot));
                if (!done && enqueue(c, "leaderboard", OM.createObjectNode().put("region", region),
                        "leaderboard:" + region, PRIORITY_LEADERBOARD)) {
                    log("🗓 leaderboard %s pus în coadă", region);
                }
            }
            Instant baselinesSlot = lastSlot(ZonedDateTime.now(ZONE), LocalTime.parse(BASELINES_TIME));
            boolean baselinesDone = exists(c, "SELECT 1 FROM crawler_jobs WHERE type = 'baselines' AND created_at >= ?",
                    Timestamp.from(baselinesSlot));
            if (!baselinesDone && enqueue(c, "baselines", OM.createObjectNode(), "baselines", PRIORITY_BASELINES)) {
                log("🗓 recalcularea mediilor (role_baselines) pusă în coadă");
            }
            if (!exists(c, "SELECT 1 FROM crawler_jobs WHERE type = 'matches' AND status IN ('queued','running')")) {
                for (String tier : TIERS) {
                    enqueue(c, "matches", OM.createObjectNode().put("tier", tier), "matches:" + tier, PRIORITY_MATCHES);
                }
                log("🗓 rundă nouă de meciuri pusă în coadă: %s", TIERS);
            }
            return null;
        });
    }

    /** Ultimul moment {@code at} (ora locală din {@code now}) care nu e în viitor. */
    static Instant lastSlot(ZonedDateTime now, LocalTime at) {
        ZonedDateTime today = now.with(at).withSecond(0).withNano(0);
        return (today.isAfter(now) ? today.minusDays(1) : today).toInstant();
    }

    static JsonNode run(Job job, Map<String, Integer> quotas, Map<String, List<String>> byRoute) throws Exception {
        switch (job.type()) {
            case "matches":
                return crawlTierAll(job.payload().path("tier").asText(), quotas, byRoute, progressOf(job));
            case "leaderboard":
                try (Connection conn = connect()) {
                    return refreshLeaderboard(conn, job.payload().path("region").asText(), progressOf(job));
                }
            case "baselines":
                try (Connection conn = connect()) {
                    return refreshBaselines(conn);
                }
            case "frames":
                return backfillFrames(job.payload().path("limit").asInt(1000), progressOf(job));
            default:
                throw new IllegalStateException("tip de job necunoscut: " + job.type());
        }
    }

    static Connection connect() throws SQLException {
        Connection conn = DriverManager.getConnection(DB_URL, DB_USER, DB_PASSWORD);
        conn.setAutoCommit(false);
        return conn;
    }

    /** "eun1:250,euw1:250" -> {eun1=250, euw1=250}, în ordinea dată. */
    static Map<String, Integer> parseQuotas(String spec) {
        Map<String, Integer> out = new LinkedHashMap<>();
        for (String part : spec.split(",")) {
            if (part.isBlank()) continue;
            String[] kv = part.trim().split(":");
            if (kv.length != 2) throw new IllegalArgumentException("CRAWL_QUOTAS invalid: '" + part + "' (format: eun1:250)");
            out.put(kv[0].trim().toLowerCase(), Integer.parseInt(kv[1].trim()));
        }
        if (out.isEmpty()) throw new IllegalArgumentException("CRAWL_QUOTAS e gol");
        return out;
    }

    /** Partea diviziei d (0..3) din cotă: împărțire egală, restul merge la primele diviziuni. */
    static int divisionShare(int quota, int d) {
        return quota / DIVISIONS.length + (d < quota % DIVISIONS.length ? 1 : 0);
    }

    // =====================================================================
    //  CRAWL LOGIC
    // =====================================================================
    /** Un job "matches": un tier pe toate platformele, câte un thread per host regional, fiecare cu conexiunea lui. */
    static JsonNode crawlTierAll(String tier, Map<String, Integer> quotas, Map<String, List<String>> byRoute,
                                 Progress progress) throws Exception {
        if (!TIERS.contains(tier)) throw new IllegalArgumentException("tier necunoscut: " + tier);
        // Crawler-ul rulează zile întregi: patch-ul se recitește la fiecare tier, altfel după un patch nou ar sări toate meciurile.
        try {
            PATCH_LATEST = getCurrentPatch();
        } catch (Exception e) {
            log("⚠ patch necitit de la DataDragon, rămâne %s: %s", PATCH_LATEST, e);
        }
        Map<Integer, ItemInfo> itemMap;
        try (Connection conn = connect()) {
            itemMap = loadItems(conn); // citit doar, deci se poate împărți între thread-uri
        }

        int total = quotas.size();
        AtomicInteger done = new AtomicInteger();
        Map<String, Stats> stats = new ConcurrentHashMap<>();
        progress.update(0, total);
        ExecutorService pool = Executors.newFixedThreadPool(byRoute.size());
        Map<String, Future<?>> threads = new LinkedHashMap<>();
        for (var e : byRoute.entrySet()) {
            threads.put(e.getKey(), pool.submit(() -> {
                try (Connection conn = connect()) {
                    for (String platform : e.getValue()) {
                        log("🎯 [%s] START %s/%s (cotă %d)", e.getKey(), platform.toUpperCase(), tier.toUpperCase(), quotas.get(platform));
                        stats.put(platform, crawlTier(conn, platform, tier, quotas.get(platform), itemMap));
                        progress.update(done.incrementAndGet(), total);
                    }
                }
                return null;
            }));
        }
        pool.shutdown();

        // Un thread căzut nu le oprește pe celelalte; jobul e marcat eșuat la final.
        List<String> failed = new ArrayList<>();
        for (var t : threads.entrySet()) {
            try {
                t.getValue().get();
            } catch (ExecutionException e) {
                failed.add(t.getKey());
                log("❌ [%s] thread oprit: %s", t.getKey(), e.getCause());
            }
        }
        if (!failed.isEmpty()) throw new IllegalStateException("thread-uri căzute: " + failed);

        var result = OM.createObjectNode();
        stats.forEach((platform, st) -> result.putObject(platform)
                .put("players", st.players).put("stored", st.stored).put("existing", st.existing).put("skipped", st.skipped));
        return result;
    }

    static class Stats { int stored, existing, skipped, players; }

    static Stats crawlTier(Connection conn, String platform, String tier, int quota,
                           Map<Integer, ItemInfo> itemMap) throws Exception {
        String tag = platform.toUpperCase() + "/" + tier.toUpperCase();
        Stats st = new Stats();

        if (APEX.contains(tier)) {
            JsonNode resp = riotGet(platform,
                    "/lol/league/v4/" + tier + "leagues/by-queue/RANKED_SOLO_5x5");
            crawlEntries(conn, platform, tier, resp.path("entries"), quota, itemMap, st, tag);
        } else {
            // Aceeași cotă pe fiecare diviziune (I..IV), ca statisticile să nu fie trase spre Gold I.
            for (int d = 0; d < DIVISIONS.length; d++) {
                int goal = st.stored + divisionShare(quota, d);
                for (int page = 1; page <= PAGES_PER_DIVISION && st.stored < goal; page++) {
                    JsonNode batch = riotGet(platform,
                            "/lol/league/v4/entries/RANKED_SOLO_5x5/" + tier.toUpperCase() + "/" + DIVISIONS[d],
                            Map.of("page", page));
                    if (batch.size() == 0) break;
                    crawlEntries(conn, platform, tier, batch, goal, itemMap, st, tag + " " + DIVISIONS[d]);
                }
            }
        }

        log("[%s] ✅ FINALIZAT: Jucători=%d, Salvate=%d/%d, Existente=%d, Ignorate=%d",
                tag, st.players, st.stored, quota, st.existing, st.skipped);
        return st;
    }

    /** Ia meciurile jucătorilor din {@code entries} până când st.stored ajunge la {@code goal}. */
    static void crawlEntries(Connection conn, String platform, String tier, JsonNode entries, int goal,
                             Map<Integer, ItemInfo> itemMap, Stats st, String tag) throws Exception {
        String route = ROUTING.get(platform);
        int i = 0;
        for (JsonNode entry : entries) {
            if (st.stored >= goal) return;
            i++;

            String puuid = puuidOf(platform, entry);
            if (puuid == null) continue;

            try {
                JsonNode matchIds = riotGet(route,
                        "/lol/match/v5/matches/by-puuid/" + enc(puuid) + "/ids",
                        Map.of("queue", 420, "count", MATCHES_PER_PLAYER, "startTime", START_TIME));

                for (JsonNode idNode : matchIds) {
                    if (st.stored >= goal) break;
                    switch (ingestMatch(conn, platform, idNode.asText(), tier, itemMap)) {
                        case 1 -> st.stored++;
                        case 0 -> st.existing++;
                        case -1 -> st.skipped++;
                    }
                }
                st.players++;
            } catch (RiotException e) {
                if (e.status == 404) continue; // jucător nu mai există
                throw e;
            }

            if (i % 10 == 0) {
                log("[%s] Progres: %d jucători | Salvate: %d/%d | Existente: %d | Ignorate: %d",
                        tag, i, st.stored, goal, st.existing, st.skipped);
            }
        }
    }

    static String puuidOf(String platform, JsonNode entry) throws Exception {
        if (entry.hasNonNull("puuid")) return entry.path("puuid").asText();
        if (!entry.hasNonNull("summonerId")) return null;
        try {
            JsonNode summoner = riotGet(platform,
                    "/lol/summoner/v4/summoners/" + enc(entry.path("summonerId").asText()));
            return summoner.path("puuid").asText();
        } catch (RiotException e) {
            if (e.status == 404) return null;
            throw e;
        }
    }

    // =====================================================================
    //  LEADERBOARD — top jucători ranked solo/duo pe regiune și tier, după LP
    // =====================================================================
    // Pagini din ladder-ul diviziei I citite per tier (~200 jucători fiecare); se păstrează cei cu cele mai multe LP.
    static final int LB_PAGES = 3;

    record LbEntry(String puuid, String division, int leaguePoints, int wins, int losses) {}

    /**
     * Reface leaderboard-ul unei regiuni. Riot ID-ul și iconița se cer doar pentru jucătorii care nu sunt în
     * tabela players (sau verificați acum peste 7 zile), deci după prima rulare costă cam o cerere de ladder per tier.
     */
    static JsonNode refreshLeaderboard(Connection conn, String region, Progress progress) throws Exception {
        if (!ROUTING.containsKey(region)) throw new IllegalArgumentException("regiune necunoscută: " + region);
        int players = 0, newPlayers = 0, done = 0;
        progress.update(0, ALL_TIERS.size());
        for (String tier : ALL_TIERS) {
            List<JsonNode> ladder = new ArrayList<>();
            if (APEX.contains(tier)) {
                riotGet(region, "/lol/league/v4/" + tier + "leagues/by-queue/RANKED_SOLO_5x5")
                        .path("entries").forEach(ladder::add);
            } else {
                for (int page = 1; page <= LB_PAGES; page++) {
                    JsonNode batch = riotGet(region,
                            "/lol/league/v4/entries/RANKED_SOLO_5x5/" + tier.toUpperCase() + "/I", Map.of("page", page));
                    if (batch.size() == 0) break;
                    batch.forEach(ladder::add);
                }
            }
            ladder.sort(Comparator.comparingInt((JsonNode e) -> e.path("leaguePoints").asInt()).reversed());

            // O singură interogare per tier pentru jucătorii cu Riot ID cunoscut și verificat recent.
            List<String> candidates = new ArrayList<>();
            for (JsonNode e : ladder) {
                String puuid = e.path("puuid").asText("");
                if (!puuid.isEmpty()) candidates.add(puuid);
                if (candidates.size() >= LEADERBOARD_SIZE * 2) break; // loc pentru conturi pe care Riot nu le mai știe
            }
            Set<String> fresh = freshPlayers(conn, candidates);

            List<LbEntry> top = new ArrayList<>();
            for (JsonNode e : ladder) {
                if (top.size() >= LEADERBOARD_SIZE) break;
                String puuid = e.path("puuid").asText("");
                if (puuid.isEmpty()) continue;
                if (!fresh.contains(puuid)) {
                    // Jucător nou, sau nume neverificat de o săptămână (Riot ID-urile se pot schimba).
                    if (!storePlayer(conn, region, puuid)) continue;
                    newPlayers++;
                }
                top.add(new LbEntry(puuid, APEX.contains(tier) ? null : e.path("rank").asText("I"),
                        e.path("leaguePoints").asInt(), e.path("wins").asInt(), e.path("losses").asInt()));
            }
            saveLeaderboard(conn, region, tier, top);
            players += top.size();
            progress.update(++done, ALL_TIERS.size());
            log("[LB %s/%s] %d jucători", region.toUpperCase(), tier.toUpperCase(), top.size());
        }
        return OM.createObjectNode().put("region", region).put("tiers", done)
                .put("players", players).put("newPlayers", newPlayers);
    }

    /** Din {@code puuids}, cei salvați cu un Riot ID citit de la Riot în ultimele 7 zile. */
    static Set<String> freshPlayers(Connection conn, List<String> puuids) throws SQLException {
        Set<String> out = new HashSet<>();
        if (puuids.isEmpty()) return out;
        try (PreparedStatement ps = conn.prepareStatement("SELECT puuid FROM players WHERE puuid = ANY(?) "
                + "AND name_checked_at > now() - interval '7 days'")) {
            ps.setArray(1, conn.createArrayOf("text", puuids.toArray()));
            ResultSet rs = ps.executeQuery();
            while (rs.next()) out.add(rs.getString(1));
        }
        conn.commit();
        return out;
    }

    /** Salvează Riot ID-ul, nivelul și iconița unui jucător din ladder. False dacă Riot nu mai știe contul. */
    static boolean storePlayer(Connection conn, String region, String puuid) throws Exception {
        String route = ROUTING.get(region);
        if ("sea".equals(route)) route = "asia"; // account-v1 nu are rută sea; conturile sunt globale
        JsonNode account, summoner;
        try {
            account = riotGet(route, "/riot/account/v1/accounts/by-puuid/" + enc(puuid));
            summoner = riotGet(region, "/lol/summoner/v4/summoners/by-puuid/" + enc(puuid));
        } catch (RiotException e) {
            if (e.status == 404) return false;
            throw e;
        }
        String gameName = account.path("gameName").asText("");
        String tagLine = account.path("tagLine").asText("");
        if (gameName.isEmpty() || tagLine.isEmpty()) return false;
        try {
            // Un Riot ID poate fi reatribuit altui cont; îl eliberăm înainte de insert.
            update(conn, "DELETE FROM players WHERE region = ? AND lower(game_name) = lower(?) "
                    + "AND lower(tag_line) = lower(?) AND puuid <> ?", region, gameName, tagLine, puuid);
            update(conn, "INSERT INTO players (puuid, region, game_name, tag_line, summoner_level, profile_icon_id) "
                            + "VALUES (?,?,?,?,?,?) ON CONFLICT (puuid) DO UPDATE SET game_name = EXCLUDED.game_name, "
                            + "tag_line = EXCLUDED.tag_line, summoner_level = EXCLUDED.summoner_level, "
                            + "profile_icon_id = EXCLUDED.profile_icon_id, name_checked_at = now()",
                    puuid, region, gameName, tagLine,
                    summoner.path("summonerLevel").asInt(), summoner.path("profileIconId").asInt());
            conn.commit();
        } catch (SQLException e) {
            conn.rollback();
            throw e;
        }
        return true;
    }

    /** Înlocuiește leaderboard-ul unui tier într-o singură tranzacție, ca cititorii să nu-l vadă pe jumătate scris. */
    static void saveLeaderboard(Connection conn, String region, String tier, List<LbEntry> top) throws SQLException {
        try {
            update(conn, "DELETE FROM leaderboard_entries WHERE region = ? AND tier = ?", region, tier);
            try (PreparedStatement ps = conn.prepareStatement(
                    "INSERT INTO leaderboard_entries (region, tier, rank, puuid, division, league_points, wins, losses) "
                            + "VALUES (?,?,?,?,?,?,?,?)")) {
                int rank = 0;
                for (LbEntry e : top) {
                    ps.setString(1, region);
                    ps.setString(2, tier);
                    ps.setInt(3, ++rank);
                    ps.setString(4, e.puuid());
                    ps.setString(5, e.division());
                    ps.setInt(6, e.leaguePoints());
                    ps.setInt(7, e.wins());
                    ps.setInt(8, e.losses());
                    ps.addBatch();
                }
                ps.executeBatch();
            }
            conn.commit();
        } catch (SQLException e) {
            conn.rollback();
            throw e;
        }
    }

    // =====================================================================
    //  BASELINES — mediile pentru carry score (role_baselines, KAN-164)
    // =====================================================================
    // Câte patch-uri recente se recalculează (cel curent + cel anterior, pentru fallback).
    static final int BASELINE_PATCHES = 2;

    /** "{0.01,0.02,...,0.99}": percentilele 1..99, ca parametru pentru percentile_cont. */
    static final String PERCENTILE_FRACTIONS = java.util.stream.IntStream.rangeClosed(1, 99)
            .mapToObj(i -> String.format(Locale.ROOT, "%.2f", i / 100.0))
            .collect(Collectors.joining(",", "{", "}"));

    /**
     * Pentru fiecare patch, tier și rol: distribuția fiecărei statistici (percentilele 1..99), din meciurile
     * ranked solo/duo. Rândurile cu tier = 'all' adună toate tier-urile (pentru "all relative").
     * Statisticile care lipsesc (NULL la meciurile vechi) sunt sărite. Parametri: patch-urile, percentilele.
     */
    static final String BASELINES_SQL = """
            WITH p AS (
              SELECT mp.patch, mp.tier_bucket, mp.role, mp.kills, mp.deaths, mp.assists, mp.cs, mp.gold, mp.damage,
                     mp.vision_score, mp.damage_to_turrets, mp.damage_to_objectives, mp.damage_taken, mp.damage_mitigated,
                     mp.wards_placed, mp.wards_killed, mp.heal_shield_allies, mp.cc_time,
                     mp.game_duration / 60.0::float8 AS mins,
                     sum(mp.kills) OVER t AS team_kills,
                     sum(mp.damage) OVER t AS team_damage,
                     sum(mp.damage_taken + mp.damage_mitigated) OVER t AS team_taken
              FROM match_participants mp
              WHERE mp.queue_id = 420 AND mp.patch = ANY(?)
              WINDOW t AS (PARTITION BY mp.match_id, mp.team_id)
            ),
            v AS (
              SELECT patch, tier_bucket AS tier, role, s.stat, s.val
              FROM p CROSS JOIN LATERAL (VALUES
                ('kda',            (kills + assists)::float8 / greatest(deaths, 1)),
                ('deaths_pm',      deaths / mins),
                ('kp',             (kills + assists)::float8 / nullif(team_kills, 0)::float8),
                ('dpm',            damage / mins),
                ('dmg_share',      damage::float8 / nullif(team_damage, 0)::float8),
                ('cspm',           cs / mins),
                ('gpm',            gold / mins),
                ('vspm',           vision_score / mins),
                ('turret_dpm',     damage_to_turrets / mins),
                ('objective_dpm',  damage_to_objectives / mins),
                ('taken_share',    (damage_taken + damage_mitigated)::float8 / nullif(team_taken, 0)::float8),
                ('wards_pm',       (wards_placed + wards_killed) / mins),
                ('heal_shield_pm', heal_shield_allies / mins),
                ('cc_pm',          cc_time / mins)
              ) AS s(stat, val)
              WHERE role IS NOT NULL AND s.val IS NOT NULL
            ),
            g AS (
              SELECT patch, tier, role, stat, val FROM v
              UNION ALL
              SELECT patch, 'all', role, stat, val FROM v
            )
            INSERT INTO role_baselines (patch, tier, role, stat, games, percentiles, updated_at)
            SELECT patch, tier, role, stat, count(*), percentile_cont(?::float8[]) WITHIN GROUP (ORDER BY val), now()
            FROM g GROUP BY patch, tier, role, stat
            ON CONFLICT (patch, tier, role, stat) DO UPDATE
              SET games = EXCLUDED.games, percentiles = EXCLUDED.percentiles, updated_at = EXCLUDED.updated_at
            """;

    /** Un job "baselines": recalculează role_baselines pentru ultimele BASELINE_PATCHES patch-uri. */
    static JsonNode refreshBaselines(Connection conn) throws SQLException {
        List<String> patches = new ArrayList<>();
        try (PreparedStatement ps = conn.prepareStatement(
                "SELECT patch FROM (SELECT DISTINCT patch FROM matches WHERE queue_id = 420) x "
                        + "ORDER BY string_to_array(patch, '.')::int[] DESC LIMIT ?")) {
            ps.setInt(1, BASELINE_PATCHES);
            ResultSet rs = ps.executeQuery();
            while (rs.next()) patches.add(rs.getString(1));
        }
        int rows = 0;
        if (!patches.isEmpty()) {
            try (PreparedStatement ps = conn.prepareStatement(BASELINES_SQL)) {
                ps.setArray(1, conn.createArrayOf("text", patches.toArray()));
                ps.setString(2, PERCENTILE_FRACTIONS);
                rows = ps.executeUpdate();
            }
        }
        conn.commit();
        log("[BASELINES] %d rânduri pentru patch-urile %s", rows, patches);
        var result = OM.createObjectNode().put("rows", rows);
        patches.forEach(result.putArray("patches")::add);
        return result;
    }

    // =====================================================================
    //  MATCH INGEST — descarcă și salvează un meci
    // =====================================================================
    static final int REMAKE_SECONDS = 300;
    static final Map<Integer, String> SKILL_LETTER = Map.of(1,"Q", 2,"W", 3,"E", 4,"R");
    static final Map<String, String> ROLE_MAP = Map.of(
            "TOP","top", "JUNGLE","jungle", "MIDDLE","mid", "BOTTOM","adc", "UTILITY","support");
    static final Set<Integer> RANKED_QUEUES = Set.of(420, 440);

    /** @return 1=stored, 0=exists, -1=skipped */
    static int ingestMatch(Connection conn, String platform, String matchId, String tierBucket,
                           Map<Integer, ItemInfo> itemMap) throws Exception {
        // Deja există?
        try (PreparedStatement ps = conn.prepareStatement("SELECT 1 FROM matches WHERE match_id = ?")) {
            ps.setString(1, matchId);
            if (ps.executeQuery().next()) return 0;
        }

        String route = ROUTING.get(platform);
        JsonNode m = riotGet(route, "/lol/match/v5/matches/" + enc(matchId));
        JsonNode info = m.path("info");

        int queueId = info.path("queueId").asInt();
        if (!RANKED_QUEUES.contains(queueId)
                || info.path("gameDuration").asInt() < REMAKE_SECONDS
                || info.path("participants").size() != 10) {
            return -1;
        }

        String gameVersion = info.path("gameVersion").asText();
        String patch = patchOf(gameVersion);

        if (!patch.equals(PATCH_LATEST)) {
            // if patch is not latest, skip match
            return -1;
        }

        long gameCreation = info.path("gameCreation").asLong();
        int gameDuration = info.path("gameDuration").asInt();

        // Timeline (sampled)
        JsonNode timeline = null;
        if (ThreadLocalRandom.current().nextDouble() < TIMELINE_SAMPLE_RATE) {
            try {
                timeline = riotGet(route, "/lol/match/v5/matches/" + enc(matchId) + "/timeline");
            } catch (Exception e) { /* lipsă timeline nu blochează meciul */ }
        }

        int winningTeam = 100;
        for (JsonNode t : info.path("teams")) {
            if (t.path("win").asBoolean()) { winningTeam = t.path("teamId").asInt(); break; }
        }

        // INSERT match
        try (PreparedStatement ps = conn.prepareStatement(
                "INSERT INTO matches (match_id, region, queue_id, patch, game_version, game_creation, "
                        + "game_duration, winning_team, tier_bucket) VALUES (?,?,?,?,?,?,?,?,?) "
                        + "ON CONFLICT (match_id) DO NOTHING")) {
            ps.setString(1, matchId);
            ps.setString(2, platform);
            ps.setInt(3, queueId);
            ps.setString(4, patch);
            ps.setString(5, gameVersion);
            ps.setLong(6, gameCreation);
            ps.setInt(7, gameDuration);
            ps.setInt(8, winningTeam);
            ps.setString(9, tierBucket);
            if (ps.executeUpdate() == 0) { conn.rollback(); return 0; }
        }

        // INSERT participants
        String pSql = "INSERT INTO match_participants ("
                + "match_id, puuid, game_name, tag_line, team_id, champion_id, role, win, "
                + "kills, deaths, assists, cs, gold, damage, vision_score, champ_level, "
                + "items, boots, completed_items, core_items, spell1, spell2, "
                + "primary_style, sub_style, keystone, primary_perks, secondary_perks, stat_shards, "
                + "skill_order, skill_max_order, starting_items, item_order, "
                + "patch, queue_id, region, tier_bucket, game_creation, game_duration, "
                + "damage_to_turrets, damage_to_objectives, damage_taken, damage_mitigated, "
                + "wards_placed, wards_killed, heal_shield_allies, cc_time) VALUES ("
                + "?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?::int[],?,?::int[],?::int[],?,?,"
                + "?,?,?,?::int[],?::int[],?::int[],?,?,?::int[],?::int[],?,?,?,?,?,?,"
                + "?,?,?,?,?,?,?,?)";

        try (PreparedStatement ps = conn.prepareStatement(pSql)) {
            for (JsonNode p : info.path("participants")) {
                List<Integer> slots = new ArrayList<>();
                for (int i = 0; i < 6; i++) slots.add(p.path("item" + i).asInt());
                List<Integer> allItems = new ArrayList<>(slots);
                allItems.add(p.path("item6").asInt());
                // Role quests: bot laners get boots in a separate slot (roleBoundItem), not in item0..item5.
                List<Integer> withRoleItem = new ArrayList<>(slots);
                withRoleItem.add(p.path("roleBoundItem").asInt(0));
                Classified cls = classify(withRoleItem, itemMap);
                Runes runes = runesOf(p);
                String puuid = p.path("puuid").asText();
                TimelineInfo ti = timeline == null ? null : parseTimeline(timeline, puuid, itemMap);

                ps.setString(1, matchId);
                ps.setString(2, puuid);
                ps.setString(3, textOrNull(p, "riotIdGameName"));
                ps.setString(4, textOrNull(p, "riotIdTagline"));
                ps.setInt(5, p.path("teamId").asInt());
                ps.setInt(6, p.path("championId").asInt());
                String role = ROLE_MAP.get(p.path("teamPosition").asText());
                if (role != null) ps.setString(7, role); else ps.setNull(7, Types.VARCHAR);
                ps.setBoolean(8, p.path("win").asBoolean());
                ps.setInt(9, p.path("kills").asInt());
                ps.setInt(10, p.path("deaths").asInt());
                ps.setInt(11, p.path("assists").asInt());
                ps.setInt(12, p.path("totalMinionsKilled").asInt() + p.path("neutralMinionsKilled").asInt());
                ps.setInt(13, p.path("goldEarned").asInt());
                ps.setInt(14, p.path("totalDamageDealtToChampions").asInt());
                ps.setInt(15, p.path("visionScore").asInt());
                ps.setInt(16, p.path("champLevel").asInt());
                ps.setString(17, intArray(allItems));
                if (cls.boots != null) ps.setInt(18, cls.boots); else ps.setNull(18, Types.INTEGER);
                ps.setString(19, intArray(cls.completedItems));
                ps.setString(20, intArray(cls.coreItems));
                ps.setInt(21, p.path("summoner1Id").asInt());
                ps.setInt(22, p.path("summoner2Id").asInt());
                if (runes.primaryStyle != null) ps.setInt(23, runes.primaryStyle); else ps.setNull(23, Types.INTEGER);
                if (runes.subStyle != null) ps.setInt(24, runes.subStyle); else ps.setNull(24, Types.INTEGER);
                if (runes.keystone != null) ps.setInt(25, runes.keystone); else ps.setNull(25, Types.INTEGER);
                ps.setString(26, intArray(runes.primaryPerks));
                ps.setString(27, intArray(runes.secondaryPerks));
                ps.setString(28, intArray(runes.statShards));
                ps.setString(29, ti == null ? null : ti.skillOrder);
                ps.setString(30, ti == null ? null : ti.skillMaxOrder);
                ps.setString(31, ti == null ? null : intArray(ti.startingItems));
                ps.setString(32, ti == null ? null : intArray(ti.itemOrder));
                ps.setString(33, patch);
                ps.setInt(34, queueId);
                ps.setString(35, platform);
                ps.setString(36, tierBucket);
                ps.setLong(37, gameCreation);
                ps.setInt(38, gameDuration);
                setIntOrNull(ps, 39, intOrNull(p, "damageDealtToTurrets"));
                setIntOrNull(ps, 40, intOrNull(p, "damageDealtToObjectives"));
                setIntOrNull(ps, 41, intOrNull(p, "totalDamageTaken"));
                setIntOrNull(ps, 42, intOrNull(p, "damageSelfMitigated"));
                setIntOrNull(ps, 43, intOrNull(p, "wardsPlaced"));
                setIntOrNull(ps, 44, intOrNull(p, "wardsKilled"));
                setIntOrNull(ps, 45, healShieldOnAllies(p));
                setIntOrNull(ps, 46, intOrNull(p, "timeCCingOthers"));
                ps.addBatch();
            }
            ps.executeBatch();
        }

        // INSERT bans
        try (PreparedStatement ps = conn.prepareStatement(
                "INSERT INTO match_bans (match_id, team_id, pick_turn, champion_id) VALUES (?,?,?,?) ON CONFLICT DO NOTHING")) {
            for (JsonNode team : info.path("teams")) {
                for (JsonNode ban : team.path("bans")) {
                    if (ban.path("championId").asInt() <= 0) continue;
                    ps.setString(1, matchId);
                    ps.setInt(2, team.path("teamId").asInt());
                    ps.setInt(3, ban.path("pickTurn").asInt());
                    ps.setInt(4, ban.path("championId").asInt());
                    ps.addBatch();
                }
            }
            ps.executeBatch();
        }

        // Game state per minute (live win-chance model), from the same timeline.
        if (timeline != null && FRAMES_ENABLED) {
            Timeline tables = parseTimelineTables(timeline, teamsOf(info), itemMap);
            if (tables != null) {
                boolean surrender = false, early = false;
                for (JsonNode p : info.path("participants")) {
                    surrender |= p.path("gameEndedInSurrender").asBoolean(false);
                    early |= p.path("gameEndedInEarlySurrender").asBoolean(false);
                }
                storeTimeline(conn, matchId, tables, surrender, early);
            }
        }

        conn.commit();
        return 1;
    }

    // =====================================================================
    //  TIMELINE PARSING
    // =====================================================================
    record TimelineInfo(String skillOrder, String skillMaxOrder, List<Integer> startingItems, List<Integer> itemOrder) {}

    static TimelineInfo parseTimeline(JsonNode tl, String puuid, Map<Integer, ItemInfo> itemMap) {
        int participantId = -1;
        JsonNode parts = tl.path("metadata").path("participants");
        for (int i = 0; i < parts.size(); i++)
            if (parts.get(i).asText().equals(puuid)) participantId = i + 1;
        if (participantId < 1) return null;

        List<Integer> skills = new ArrayList<>();
        List<Integer> starting = new ArrayList<>();
        List<Integer> purchases = new ArrayList<>();

        for (JsonNode frame : tl.path("info").path("frames")) {
            for (JsonNode e : frame.path("events")) {
                if (e.path("participantId").asInt(-1) != participantId) continue;
                String type = e.path("type").asText();
                if (type.equals("SKILL_LEVEL_UP") && e.path("levelUpType").asText().equals("NORMAL")
                        && e.path("skillSlot").asInt(0) > 0) {
                    skills.add(e.path("skillSlot").asInt());
                } else if (type.equals("ITEM_PURCHASED") && e.path("itemId").asInt(0) > 0) {
                    int itemId = e.path("itemId").asInt();
                    purchases.add(itemId);
                    if (e.path("timestamp").asLong() <= 90_000) starting.add(itemId);
                } else if (type.equals("ITEM_UNDO") && e.path("beforeId").asInt(0) > 0) {
                    Integer undone = e.path("beforeId").asInt();
                    int idx = lastIndexOf(starting, undone);
                    if (idx >= 0) starting.remove(idx);
                    int jdx = lastIndexOf(purchases, undone);
                    if (jdx >= 0) purchases.remove(jdx);
                }
            }
        }
        if (skills.isEmpty()) return null;

        // Skill max order
        Map<Integer, Integer> counts = new HashMap<>(Map.of(1,0, 2,0, 3,0));
        Set<String> maxed = new LinkedHashSet<>();
        for (int s : skills) {
            if (counts.containsKey(s)) {
                counts.merge(s, 1, Integer::sum);
                if (counts.get(s) == 5) maxed.add(SKILL_LETTER.get(s));
            }
        }
        for (int s : new int[]{1,2,3}) maxed.add(SKILL_LETTER.get(s));

        StringBuilder order = new StringBuilder();
        for (int i = 0; i < Math.min(18, skills.size()); i++) order.append(SKILL_LETTER.get(skills.get(i)));

        // Item order: completed non-boots items in purchase order
        List<Integer> itemOrder = completedInOrder(purchases, itemMap);

        return new TimelineInfo(order.toString(), String.join(">", maxed),
                starting.stream().sorted().toList(), itemOrder);
    }

    // =====================================================================
    //  TIMELINE TABLES: raw per-minute game state for the live win-chance model
    //  (match_timeline_meta / _participants / _frames / _events, migration V14)
    // =====================================================================
    static volatile boolean FRAMES_ENABLED = false; // set in main() when the match_timeline_frames table exists

    record TlPlayer(int participantId, String puuid, int team) {}

    record PlayerFrame(int frame, int participantId, int tsMs, int totalGold, int currentGold, int xp, int level,
                       int minions, int jungle, Integer posX, Integer posY, int kills, int deaths, int assists,
                       List<Integer> items, int itemGold) {}

    record TlEvent(int idx, int tsMs, String type, String subtype, String lane, Integer team, Integer killer,
                   Integer victim, List<Integer> assists, Integer bounty, Integer posX, Integer posY) {}

    record Timeline(int intervalMs, int frameCount, List<TlPlayer> players, List<PlayerFrame> frames,
                    List<TlEvent> events) {}

    static int otherTeam(int team) { return team == 100 ? 200 : 100; }

    private static Integer posOf(JsonNode pos, String axis) {
        return pos == null || pos.isMissingNode() || !pos.has(axis) ? null : pos.get(axis).asInt();
    }

    private static List<Integer> idList(JsonNode arr) {
        List<Integer> out = new ArrayList<>();
        if (arr != null && arr.isArray()) arr.forEach(n -> out.add(n.asInt()));
        return out;
    }

    /**
     * Reads a Riot timeline into one row per player per frame plus the game events. {@code teamOf} maps puuid to team
     * (100/200); {@code itemMap} gives full item costs. Each frame's events happened since the previous frame, so they
     * are applied before that frame's snapshot (everything is "as of timestamp_ms"). Null when the timeline does not
     * have the 10 players of the match.
     */
    static Timeline parseTimelineTables(JsonNode tl, Map<String, Integer> teamOf, Map<Integer, ItemInfo> itemMap) {
        JsonNode puuids = tl.path("metadata").path("participants");
        List<TlPlayer> players = new ArrayList<>();
        int[] team = new int[11]; // by participantId 1..10
        for (int i = 0; i < puuids.size() && i < 10; i++) {
            Integer t = teamOf.get(puuids.get(i).asText());
            if (t == null) return null;
            team[i + 1] = t;
            players.add(new TlPlayer(i + 1, puuids.get(i).asText(), t));
        }
        if (players.size() != 10) return null;

        int[] kills = new int[11], deaths = new int[11], assists = new int[11];
        List<Map<Integer, Integer>> inv = new ArrayList<>(); // participantId -> itemId -> count
        for (int i = 0; i <= 10; i++) inv.add(new TreeMap<>());
        List<PlayerFrame> frames = new ArrayList<>();
        List<TlEvent> events = new ArrayList<>();
        JsonNode all = tl.path("info").path("frames");

        for (int f = 0; f < all.size(); f++) {
            JsonNode frame = all.get(f);
            for (JsonNode e : frame.path("events")) {
                int ts = e.path("timestamp").asInt();
                int pid = e.path("participantId").asInt(0);
                String type = e.path("type").asText();
                Map<Integer, Integer> bag = pid >= 1 && pid <= 10 ? inv.get(pid) : null;
                switch (type) {
                    case "ITEM_PURCHASED" -> { if (bag != null) bag.merge(e.path("itemId").asInt(), 1, Integer::sum); }
                    case "ITEM_SOLD", "ITEM_DESTROYED" -> { if (bag != null) dropItem(bag, e.path("itemId").asInt()); }
                    case "ITEM_UNDO" -> {
                        if (bag != null) {
                            dropItem(bag, e.path("beforeId").asInt());
                            if (e.path("afterId").asInt(0) > 0) bag.merge(e.path("afterId").asInt(), 1, Integer::sum);
                        }
                    }
                    case "CHAMPION_KILL" -> {
                        int killer = e.path("killerId").asInt(0), victim = e.path("victimId").asInt(0);
                        if (victim < 1 || victim > 10) continue;
                        deaths[victim]++;
                        if (killer >= 1 && killer <= 10) kills[killer]++;
                        List<Integer> helpers = idList(e.path("assistingParticipantIds"));
                        for (int a : helpers) if (a >= 1 && a <= 10) assists[a]++;
                        int gained = killer >= 1 && killer <= 10 ? team[killer] : otherTeam(team[victim]);
                        JsonNode pos = e.path("position");
                        events.add(new TlEvent(events.size(), ts, type, null, null, gained, killer, victim, helpers,
                                e.path("bounty").asInt(0) + e.path("shutdownBounty").asInt(0),
                                posOf(pos, "x"), posOf(pos, "y")));
                    }
                    case "ELITE_MONSTER_KILL" -> {
                        int t = e.path("killerTeamId").asInt();
                        if (t != 100 && t != 200) continue;
                        String sub = e.path("monsterSubType").asText("");
                        JsonNode pos = e.path("position");
                        events.add(new TlEvent(events.size(), ts, type, sub.isEmpty() ? e.path("monsterType").asText() : sub,
                                null, t, e.path("killerId").asInt(0), null, idList(e.path("assistingParticipantIds")),
                                null, posOf(pos, "x"), posOf(pos, "y")));
                    }
                    case "BUILDING_KILL" -> {
                        int owner = e.path("teamId").asInt(); // the team that LOST the building
                        if (owner != 100 && owner != 200) continue;
                        String sub = e.path("buildingType").asText();
                        if (e.hasNonNull("towerType")) sub += "/" + e.path("towerType").asText();
                        JsonNode pos = e.path("position");
                        events.add(new TlEvent(events.size(), ts, type, sub, e.path("laneType").asText(null),
                                otherTeam(owner), e.path("killerId").asInt(0), null,
                                idList(e.path("assistingParticipantIds")), null, posOf(pos, "x"), posOf(pos, "y")));
                    }
                    case "TURRET_PLATE_DESTROYED" -> {
                        int owner = e.path("teamId").asInt();
                        if (owner != 100 && owner != 200) continue;
                        JsonNode pos = e.path("position");
                        events.add(new TlEvent(events.size(), ts, type, null, e.path("laneType").asText(null),
                                otherTeam(owner), e.path("killerId").asInt(0), null, List.of(), null,
                                posOf(pos, "x"), posOf(pos, "y")));
                    }
                    case "DRAGON_SOUL_GIVEN" -> {
                        int t = e.path("teamId").asInt();
                        if (t != 100 && t != 200) continue;
                        events.add(new TlEvent(events.size(), ts, type, e.path("name").asText(null), null, t, null,
                                null, List.of(), null, null, null));
                    }
                    case "FEAT_UPDATE" -> {
                        int t = e.path("teamId").asInt();
                        if (t != 100 && t != 200) continue;
                        events.add(new TlEvent(events.size(), ts, type,
                                e.path("featType").asText("") + ":" + e.path("featValue").asText(""), null, t, null,
                                null, List.of(), null, null, null));
                    }
                    case "GAME_END" -> events.add(new TlEvent(events.size(), ts, type, null, null,
                            e.path("winningTeam").asInt(0) == 0 ? null : e.path("winningTeam").asInt(), null, null,
                            List.of(), null, null, null));
                    default -> { }
                }
            }

            JsonNode pf = frame.path("participantFrames");
            for (int pid = 1; pid <= 10; pid++) {
                JsonNode p = pf.path(String.valueOf(pid));
                if (p.isMissingNode()) return null;
                List<Integer> items = new ArrayList<>();
                int itemGold = 0;
                for (var en : inv.get(pid).entrySet()) {
                    ItemInfo info = itemMap == null ? null : itemMap.get(en.getKey());
                    for (int k = 0; k < en.getValue(); k++) {
                        items.add(en.getKey());
                        if (info != null) itemGold += info.cost();
                    }
                }
                JsonNode pos = p.path("position");
                frames.add(new PlayerFrame(f, pid, frame.path("timestamp").asInt(), p.path("totalGold").asInt(),
                        p.path("currentGold").asInt(), p.path("xp").asInt(), p.path("level").asInt(1),
                        p.path("minionsKilled").asInt(), p.path("jungleMinionsKilled").asInt(),
                        posOf(pos, "x"), posOf(pos, "y"), kills[pid], deaths[pid], assists[pid], items, itemGold));
            }
        }
        return new Timeline(tl.path("info").path("frameInterval").asInt(60_000), all.size(), players, frames, events);
    }

    private static void dropItem(Map<Integer, Integer> bag, int itemId) {
        bag.computeIfPresent(itemId, (k, n) -> n <= 1 ? null : n - 1);
    }

    /** puuid -> team of a match from Riot match data (info.participants). */
    static Map<String, Integer> teamsOf(JsonNode info) {
        Map<String, Integer> out = new HashMap<>();
        for (JsonNode p : info.path("participants")) out.put(p.path("puuid").asText(), p.path("teamId").asInt());
        return out;
    }

    /** Writes one match's timeline tables (part of the caller's transaction). Flags may be null when unknown. */
    static void storeTimeline(Connection conn, String matchId, Timeline t, Boolean surrender, Boolean earlySurrender)
            throws SQLException {
        try (PreparedStatement ps = conn.prepareStatement(
                "INSERT INTO match_timeline_meta (match_id, frame_interval_ms, frame_count, ended_in_surrender, "
                        + "ended_in_early_surrender) VALUES (?,?,?,?,?) ON CONFLICT DO NOTHING")) {
            ps.setString(1, matchId);
            ps.setInt(2, t.intervalMs());
            ps.setInt(3, t.frameCount());
            ps.setObject(4, surrender);
            ps.setObject(5, earlySurrender);
            ps.executeUpdate();
        }
        try (PreparedStatement ps = conn.prepareStatement(
                "INSERT INTO match_timeline_participants (match_id, participant_id, puuid, team_id) VALUES (?,?,?,?) "
                        + "ON CONFLICT DO NOTHING")) {
            for (TlPlayer p : t.players()) {
                ps.setString(1, matchId); ps.setInt(2, p.participantId()); ps.setString(3, p.puuid()); ps.setInt(4, p.team());
                ps.addBatch();
            }
            ps.executeBatch();
        }
        try (PreparedStatement ps = conn.prepareStatement(
                "INSERT INTO match_timeline_frames (match_id, frame, participant_id, timestamp_ms, total_gold, "
                        + "current_gold, xp, level, minions_killed, jungle_minions_killed, pos_x, pos_y, kills, deaths, "
                        + "assists, items, item_gold) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?::int[],?) ON CONFLICT DO NOTHING")) {
            for (PlayerFrame r : t.frames()) {
                Object[] v = {matchId, r.frame(), r.participantId(), r.tsMs(), r.totalGold(), r.currentGold(), r.xp(),
                        r.level(), r.minions(), r.jungle(), r.posX(), r.posY(), r.kills(), r.deaths(), r.assists(),
                        intArray(r.items()), r.itemGold()};
                for (int i = 0; i < v.length; i++) ps.setObject(i + 1, v[i]);
                ps.addBatch();
            }
            ps.executeBatch();
        }
        try (PreparedStatement ps = conn.prepareStatement(
                "INSERT INTO match_timeline_events (match_id, event_idx, timestamp_ms, type, subtype, lane, team_id, "
                        + "killer_id, victim_id, assist_ids, bounty, pos_x, pos_y) "
                        + "VALUES (?,?,?,?,?,?,?,?,?,?::int[],?,?,?) ON CONFLICT DO NOTHING")) {
            for (TlEvent e : t.events()) {
                Object[] v = {matchId, e.idx(), e.tsMs(), e.type(), e.subtype(), e.lane(), e.team(), e.killer(),
                        e.victim(), intArray(e.assists()), e.bounty(), e.posX(), e.posY()};
                for (int i = 0; i < v.length; i++) ps.setObject(i + 1, v[i]);
                ps.addBatch();
            }
            ps.executeBatch();
        }
    }

    /**
     * Job 'frames': downloads timelines of matches already stored that have no timeline rows yet (newest first) and
     * saves them. One Riot call per match. Payload: {"limit": 5000}. Enqueue it by hand, for example:
     * INSERT INTO crawler_jobs (type, payload, priority) VALUES ('frames', '{"limit": 5000}', 1);
     */
    static JsonNode backfillFrames(int limit, Progress progress) throws Exception {
        Map<Integer, ItemInfo> itemMap = withDb(CrawlerMain::loadItems);
        List<String[]> todo = withDb(c -> {
            List<String[]> out = new ArrayList<>();
            try (PreparedStatement ps = c.prepareStatement(
                    "SELECT m.match_id, m.region FROM matches m WHERE m.queue_id IN (420, 440) "
                            + "AND NOT EXISTS (SELECT 1 FROM match_timeline_meta f WHERE f.match_id = m.match_id) "
                            + "ORDER BY m.game_creation DESC LIMIT ?")) {
                ps.setInt(1, limit);
                ResultSet rs = ps.executeQuery();
                while (rs.next()) out.add(new String[]{rs.getString(1), rs.getString(2)});
            }
            return out;
        });
        int stored = 0, failed = 0, done = 0;
        progress.update(0, todo.size());
        try (Connection conn = connect()) {
            for (String[] m : todo) {
                String matchId = m[0], route = ROUTING.get(m[1]);
                try {
                    Map<String, Integer> teams = new HashMap<>();
                    try (PreparedStatement ps = conn.prepareStatement(
                            "SELECT puuid, team_id FROM match_participants WHERE match_id = ?")) {
                        ps.setString(1, matchId);
                        ResultSet rs = ps.executeQuery();
                        while (rs.next()) teams.put(rs.getString(1), rs.getInt(2));
                    }
                    Timeline t = route == null ? null
                            : parseTimelineTables(riotGet(route, "/lol/match/v5/matches/" + enc(matchId) + "/timeline"), teams, itemMap);
                    // Stored ranked matches are already >= 5 min (remakes are skipped), surrender flags are unknown.
                    if (t == null) { failed++; conn.rollback(); }
                    else { storeTimeline(conn, matchId, t, null, false); conn.commit(); stored++; }
                } catch (Exception e) {
                    conn.rollback();
                    failed++;
                    log("⚠ timeline %s: %s", matchId, e.getMessage());
                    // An expired key fails every call: stop instead of burning through the whole list.
                    if (stored == 0 && failed >= 20) throw new IllegalStateException("the first 20 timelines all failed, last: " + e);
                }
                if (++done % 50 == 0) progress.update(done, todo.size());
            }
        }
        progress.update(done, todo.size());
        return OM.createObjectNode().put("matches", todo.size()).put("stored", stored).put("failed", failed);
    }

    static int lastIndexOf(List<Integer> list, int val) {
        for (int i = list.size() - 1; i >= 0; i--) if (list.get(i) == val) return i;
        return -1;
    }

    // =====================================================================
    //  ITEM CLASSIFICATION
    // =====================================================================
    record ItemInfo(boolean boots, boolean completed, int cost) {}
    record Classified(Integer boots, List<Integer> completedItems, List<Integer> coreItems) {}

    static Map<Integer, ItemInfo> loadItems(Connection conn) throws Exception {
        Map<Integer, ItemInfo> map = new HashMap<>();
        try (PreparedStatement ps = conn.prepareStatement(
                "SELECT a.data FROM static_assets a JOIN patches p USING (version) "
                        + "WHERE a.kind = 'items' ORDER BY p.synced_at DESC LIMIT 1")) {
            ResultSet rs = ps.executeQuery();
            if (rs.next()) {
                JsonNode data = OM.readTree(rs.getString(1)).path("data");
                var it = data.fields();
                while (it.hasNext()) {
                    var e = it.next();
                    JsonNode item = e.getValue();
                    List<String> tags = new ArrayList<>();
                    item.path("tags").forEach(t -> tags.add(t.asText()));
                    int cost = item.path("gold").path("total").asInt(0);
                    boolean purchasable = item.path("gold").path("purchasable").asBoolean(true);
                    boolean completed = !tags.contains("Consumable") && !tags.contains("Trinket")
                            && purchasable && item.path("into").size() == 0 && cost >= 1000;
                    map.put(Integer.parseInt(e.getKey()), new ItemInfo(tags.contains("Boots"), completed, cost));
                }
            }
            conn.commit();
        }
        return map;
    }

    static Classified classify(List<Integer> slots, Map<Integer, ItemInfo> map) {
        List<Integer> owned = slots.stream().filter(id -> id > 0).toList();
        if (map == null || map.isEmpty()) {
            return new Classified(null, new ArrayList<>(owned), coreOf(new ArrayList<>(owned)));
        }
        Integer boots = null;
        record Done(int id, int cost) {}
        List<Done> completed = new ArrayList<>();
        for (int id : owned) {
            ItemInfo info = map.get(id);
            if (info == null) continue;
            if (info.boots) {
                if (boots == null || info.cost > (map.containsKey(boots) ? map.get(boots).cost : 0)) boots = id;
            } else if (info.completed) {
                completed.add(new Done(id, info.cost));
            }
        }
        completed.sort(Comparator.comparingInt(Done::cost).reversed().thenComparingInt(Done::id));
        List<Integer> completedItems = completed.stream().map(Done::id).toList();
        return new Classified(boots, completedItems, coreOf(completedItems));
    }

    static List<Integer> coreOf(List<Integer> items) {
        if (items.size() < 3) return null;
        return items.subList(0, 3).stream().sorted().toList();
    }

    static List<Integer> completedInOrder(List<Integer> purchases, Map<Integer, ItemInfo> map) {
        if (purchases == null || map == null) return null;
        List<Integer> out = new ArrayList<>();
        for (int id : purchases) {
            ItemInfo info = map.get(id);
            if (info != null && info.completed && !info.boots && !out.contains(id)) out.add(id);
        }
        return out;
    }

    // =====================================================================
    //  RUNES PARSING
    // =====================================================================
    record Runes(Integer primaryStyle, Integer subStyle, Integer keystone,
                 List<Integer> primaryPerks, List<Integer> secondaryPerks, List<Integer> statShards) {}

    static Runes runesOf(JsonNode p) {
        JsonNode primary = null, sub = null;
        for (JsonNode s : p.path("perks").path("styles")) {
            if (s.path("description").asText().equals("primaryStyle")) primary = s;
            if (s.path("description").asText().equals("subStyle")) sub = s;
        }
        List<Integer> pp = new ArrayList<>(), sp = new ArrayList<>();
        if (primary != null) primary.path("selections").forEach(s -> pp.add(s.path("perk").asInt()));
        if (sub != null) sub.path("selections").forEach(s -> sp.add(s.path("perk").asInt()));
        JsonNode statPerks = p.path("perks").path("statPerks");
        return new Runes(
                primary == null ? null : primary.path("style").asInt(),
                sub == null ? null : sub.path("style").asInt(),
                pp.isEmpty() ? null : pp.get(0), pp, sp,
                List.of(statPerks.path("offense").asInt(), statPerks.path("flex").asInt(), statPerks.path("defense").asInt()));
    }

    // =====================================================================
    //  RIOT API CLIENT (cu rate limiting + retries)
    // =====================================================================
    static final ObjectMapper OM = new ObjectMapper();
    static final HttpClient HTTP = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();
    // Concurrent: thread-urile creează limiter-ele în paralel. Unul per host, deci fiecare thread are propriile limite.
    static final Map<String, SlidingLimiter> LIMITERS = new ConcurrentHashMap<>();

    static final Map<String, String> ROUTING = Map.ofEntries(
            Map.entry("na1","americas"), Map.entry("br1","americas"), Map.entry("la1","americas"), Map.entry("la2","americas"),
            Map.entry("kr","asia"), Map.entry("jp1","asia"),
            Map.entry("eun1","europe"), Map.entry("euw1","europe"), Map.entry("me1","europe"),
            Map.entry("tr1","europe"), Map.entry("ru","europe"),
            Map.entry("oc1","sea"), Map.entry("ph2","sea"), Map.entry("sg2","sea"),
            Map.entry("th2","sea"), Map.entry("tw2","sea"), Map.entry("vn2","sea"));

    static JsonNode riotGet(String host, String path) throws Exception {
        return riotGet(host, path, Map.of());
    }

    static JsonNode riotGet(String host, String path, Map<String, Object> query) throws Exception {
        if (RIOT_API_KEY.isEmpty()) throw new RuntimeException("RIOT_API_KEY nu este setat!");

        SlidingLimiter limiter = LIMITERS.computeIfAbsent(host, h -> new SlidingLimiter(RATE_LIMITS));

        String qs = query.entrySet().stream()
                .filter(e -> e.getValue() != null)
                .map(e -> e.getKey() + "=" + enc(String.valueOf(e.getValue())))
                .collect(Collectors.joining("&"));
        String url = "https://" + host + ".api.riotgames.com" + path + (qs.isEmpty() ? "" : "?" + qs);

        for (int attempt = 0; ; attempt++) {
            limiter.acquire();

            HttpResponse<String> res;
            try {
                res = HTTP.send(HttpRequest.newBuilder(URI.create(url))
                        .header("X-Riot-Token", RIOT_API_KEY)
                        .timeout(Duration.ofSeconds(30)).GET().build(),
                        HttpResponse.BodyHandlers.ofString());
            } catch (IOException e) {
                if (attempt < 3) { Thread.sleep(500L * (1L << attempt)); continue; }
                throw new RuntimeException("Riot API unreachable: " + e.getMessage(), e);
            }

            int status = res.statusCode();
            if (status / 100 == 2) return OM.readTree(res.body());
            if (status == 404) throw new RiotException(404, "Not found: " + path);
            if (status == 429 && attempt < 4) {
                long retryAfter = Long.parseLong(res.headers().firstValue("retry-after").orElse("1"));
                limiter.blockFor(retryAfter * 1000 + 250);
                continue;
            }
            if (status >= 500 && attempt < 3) { Thread.sleep(500L * (1L << attempt)); continue; }
            if (status == 401 || status == 403) throw new RiotException(status, "API key invalid/expired!");
            throw new RiotException(status, "Riot returned " + status + " for " + path);
        }
    }

    static class RiotException extends RuntimeException {
        final int status;
        RiotException(int status, String msg) { super(msg); this.status = status; }
    }

    // =====================================================================
    //  SLIDING WINDOW RATE LIMITER
    // =====================================================================
    static class SlidingLimiter {
        final int[][] limits;
        final Deque<Long> stamps = new ArrayDeque<>();
        final AtomicLong blockedUntil = new AtomicLong();

        SlidingLimiter(int[][] limits) { this.limits = limits; }

        void blockFor(long ms) {
            blockedUntil.accumulateAndGet(System.currentTimeMillis() + ms, Math::max);
        }

        synchronized void acquire() throws InterruptedException {
            long longest = 0;
            for (int[] l : limits) longest = Math.max(longest, l[1]);
            for (;;) {
                long now = System.currentTimeMillis();
                while (!stamps.isEmpty() && now - stamps.peekFirst() >= longest) stamps.pollFirst();
                long waitMs = Math.max(0, blockedUntil.get() - now);
                for (int[] l : limits) {
                    int max = l[0]; long window = l[1];
                    List<Long> inWindow = stamps.stream().filter(t -> now - t < window).toList();
                    if (inWindow.size() >= max) {
                        long oldest = inWindow.get(inWindow.size() - max);
                        waitMs = Math.max(waitMs, window - (now - oldest));
                    }
                }
                if (waitMs <= 0) { stamps.addLast(now); return; }
                Thread.sleep(waitMs + 5);
            }
        }
    }

    // =====================================================================
    //  HELPERS
    // =====================================================================
    static String patchOf(String gameVersion) {
        String[] p = gameVersion.split("\\.");
        return p[0] + "." + p[1];
    }

    static String enc(String s) {
        return URLEncoder.encode(s, StandardCharsets.UTF_8).replace("+", "%20");
    }

    static String textOrNull(JsonNode n, String field) {
        JsonNode v = n.get(field);
        return v == null || v.isNull() ? null : v.asText();
    }

    /** An int field of a participant, or null when Riot did not send it. */
    static Integer intOrNull(JsonNode n, String field) {
        JsonNode v = n.get(field);
        return v == null || v.isNull() ? null : v.asInt();
    }

    /** Healing plus shielding done on teammates, or null when Riot sent neither. */
    static Integer healShieldOnAllies(JsonNode p) {
        Integer heal = intOrNull(p, "totalHealsOnTeammates");
        Integer shield = intOrNull(p, "totalDamageShieldedOnTeammates");
        if (heal == null && shield == null) return null;
        return (heal == null ? 0 : heal) + (shield == null ? 0 : shield);
    }

    static void setIntOrNull(PreparedStatement ps, int index, Integer value) throws SQLException {
        if (value != null) ps.setInt(index, value);
        else ps.setNull(index, Types.INTEGER);
    }

    static String intArray(List<Integer> v) {
        if (v == null) return null;
        return v.stream().map(String::valueOf).collect(Collectors.joining(",", "{", "}"));
    }

    static String hostName() {
        try {
            return InetAddress.getLocalHost().getHostName();
        } catch (UnknownHostException e) {
            return "unknown-host";
        }
    }

    static String env(String key, String def) {
        String v = System.getenv(key);
        return v != null && !v.isEmpty() ? v : def;
    }

    static void log(String fmt, Object... args) {
        System.out.printf("[%s] %s%n", Instant.now().toString().substring(11, 19), String.format(fmt, args));
    }

    // Încarcă .env din directorul curent (format KEY=VALUE)
    static void loadDotEnv() {
        File f = new File(".env");
        if (!f.exists()) f = new File("lol-stats-backend-java/.env");
        if (!f.exists()) return;
        try (BufferedReader br = new BufferedReader(new FileReader(f))) {
            String line;
            while ((line = br.readLine()) != null) {
                line = line.trim();
                if (line.isEmpty() || line.startsWith("#")) continue;
                int eq = line.indexOf('=');
                if (eq < 0) continue;
                String key = line.substring(0, eq).trim();
                String val = line.substring(eq + 1).trim();
                // Actualizează variabilele noastre statice
                switch (key) {
                    case "DB_URL" -> DB_URL = val;
                    case "DB_USER" -> DB_USER = val;
                    case "DB_PASSWORD" -> DB_PASSWORD = val;
                    case "RIOT_API_KEY" -> RIOT_API_KEY = val;
                    case "PATCH_LATEST" -> PATCH_LATEST = val;
                    case "CRAWL_QUOTAS" -> QUOTAS = val;
                    case "CRAWL_PAGES" -> PAGES_PER_DIVISION = Integer.parseInt(val);
                    case "CRAWL_MATCHES_PER_PLAYER" -> MATCHES_PER_PLAYER = Integer.parseInt(val);
                    case "CRAWL_START_TIME" -> START_TIME = Long.parseLong(val);
                    case "TIMELINE_SAMPLE_RATE" -> TIMELINE_SAMPLE_RATE = Double.parseDouble(val);
                    case "LEADERBOARD_REGIONS" -> LEADERBOARD_REGIONS = val;
                    case "LEADERBOARD_SIZE" -> LEADERBOARD_SIZE = Integer.parseInt(val);
                    case "LEADERBOARD_TIME" -> LEADERBOARD_TIME = val;
                    case "BASELINES_TIME" -> BASELINES_TIME = val;
                }
            }
            log("📂 Încărcat .env din %s", f.getAbsolutePath());
        } catch (Exception e) {
            System.err.println("⚠ Nu am putut citi .env: " + e.getMessage());
        }
    }

    static String getCurrentPatch() throws Exception {
        String url = "https://ddragon.leagueoflegends.com/api/versions.json";

        int max_att = 5;
        for (int att = 0; att < max_att; att++) {
            HttpResponse<String> res;
            try {
                res = HTTP.send(
                        HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofSeconds(30)).GET().build(),
                        HttpResponse.BodyHandlers.ofString()
                );
            } catch (IOException e) {
                Thread.sleep(500L * (1L << att)); continue;
            }

            if (res.statusCode() == 200) {
                JsonNode json = OM.readTree(res.body());
                Iterator<JsonNode> it = json.elements();
                if(it.hasNext()) {
                   String patch = patchOf(it.next().asText());
                   log("Current patch (DataDragon): %s", patch);
                   return patch;
                } else {
                    throw new RuntimeException("Could not determine latest patch");
                }
            }
        }
        throw new RuntimeException("Could not get latest patch from DataDragon");
    }
}
