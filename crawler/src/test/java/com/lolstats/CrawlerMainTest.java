package com.lolstats;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

import java.time.LocalTime;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

class CrawlerMainTest {
    private static final ObjectMapper OM = new ObjectMapper();

    @Test
    void parseQuotasKeepsOrderAndValues() {
        Map<String, Integer> q = CrawlerMain.parseQuotas("eun1:250, EUW1:250,na1:200,,kr:200,oc1:100");
        assertEquals(List.of("eun1", "euw1", "na1", "kr", "oc1"), List.copyOf(q.keySet()));
        assertEquals(1000, q.values().stream().mapToInt(Integer::intValue).sum());
    }

    @Test
    void parseQuotasRejectsBadInput() {
        assertThrows(IllegalArgumentException.class, () -> CrawlerMain.parseQuotas("eun1"));
        assertThrows(IllegalArgumentException.class, () -> CrawlerMain.parseQuotas(" , "));
    }

    @Test
    void divisionSharesAddUpToQuota() {
        for (int quota : new int[]{0, 1, 3, 100, 250, 251}) {
            int sum = 0;
            for (int d = 0; d < 4; d++) sum += CrawlerMain.divisionShare(quota, d);
            assertEquals(quota, sum, "quota " + quota);
        }
        assertEquals(63, CrawlerMain.divisionShare(250, 0));
        assertEquals(62, CrawlerMain.divisionShare(250, 3));
    }

    @Test
    void everyDefaultPlatformHasARoute() {
        for (String p : CrawlerMain.parseQuotas(CrawlerMain.QUOTAS).keySet()) {
            assertNotNull(CrawlerMain.ROUTING.get(p), p);
        }
    }

    @Test
    void lastSlotIsTheLatestLeaderboardTimeNotInTheFuture() {
        ZoneId zone = ZoneId.of("Europe/Bucharest");
        LocalTime at = LocalTime.of(23, 30);
        // Before 23:30: yesterday's slot
        assertEquals(ZonedDateTime.of(2026, 12, 7, 23, 30, 0, 0, zone).toInstant(),
                CrawlerMain.lastSlot(ZonedDateTime.of(2026, 12, 8, 10, 0, 0, 0, zone), at));
        // At and after 23:30: today's slot
        assertEquals(ZonedDateTime.of(2026, 12, 8, 23, 30, 0, 0, zone).toInstant(),
                CrawlerMain.lastSlot(ZonedDateTime.of(2026, 12, 8, 23, 30, 0, 0, zone), at));
        assertEquals(ZonedDateTime.of(2026, 12, 8, 23, 30, 0, 0, zone).toInstant(),
                CrawlerMain.lastSlot(ZonedDateTime.of(2026, 12, 8, 23, 59, 59, 0, zone), at));
    }

    @Test
    void parseRegionsNormalisesAndRejectsUnknown() {
        assertEquals(List.of("eun1", "euw1"), CrawlerMain.parseRegions(" eun1, EUW1,,"));
        assertThrows(IllegalArgumentException.class, () -> CrawlerMain.parseRegions("eun1,mars1"));
    }

    @Test
    void byRouteGroupsPlatformsPerRegionalHost() {
        Map<String, List<String>> r = CrawlerMain.byRoute(List.of("eun1", "na1", "euw1", "kr"));
        assertEquals(List.of("europe", "americas", "asia"), List.copyOf(r.keySet()));
        assertEquals(List.of("eun1", "euw1"), r.get("europe"));
        assertThrows(IllegalArgumentException.class, () -> CrawlerMain.byRoute(List.of("mars1")));
    }

    @Test
    void patchOfExtractsMajorMinor() {
        assertEquals("14.23", CrawlerMain.patchOf("14.23.123.456"));
        assertEquals("15.1", CrawlerMain.patchOf("15.1.0"));
    }

    @Test
    void encEncodesParametersProperly() {
        assertEquals("Hello%20World", CrawlerMain.enc("Hello World"));
        assertEquals("G2", CrawlerMain.enc("G2"));
    }

    @Test
    void textOrNullHandlesNode() throws Exception {
        JsonNode node = OM.readTree("{\"name\":\"Ahri\",\"nullField\":null}");
        assertEquals("Ahri", CrawlerMain.textOrNull(node, "name"));
        assertNull(CrawlerMain.textOrNull(node, "nullField"));
        assertNull(CrawlerMain.textOrNull(node, "missing"));
    }

    @Test
    void intArrayFormatsSqlArray() {
        assertNull(CrawlerMain.intArray(null));
        assertEquals("{}", CrawlerMain.intArray(List.of()));
        assertEquals("{1,2,3}", CrawlerMain.intArray(List.of(1, 2, 3)));
    }

    @Test
    void runesOfParsesParticipantPerks() throws Exception {
        String json = """
        {
          "perks": {
            "styles": [
              { "description": "primaryStyle", "style": 8000, "selections": [{ "perk": 8010 }] },
              { "description": "subStyle", "style": 8400, "selections": [{ "perk": 8444 }] }
            ],
            "statPerks": { "offense": 5008, "flex": 5008, "defense": 5001 }
          }
        }
        """;
        JsonNode p = OM.readTree(json);
        CrawlerMain.Runes runes = CrawlerMain.runesOf(p);
        assertNotNull(runes);
        assertEquals(8000, runes.primaryStyle());
        assertEquals(8400, runes.subStyle());
        assertEquals(8010, runes.keystone());
        assertEquals(List.of(8010), runes.primaryPerks());
        assertEquals(List.of(8444), runes.secondaryPerks());
        assertEquals(List.of(5008, 5008, 5001), runes.statShards());
    }

    @Test
    void classifyAndCoreItems() {
        Map<Integer, CrawlerMain.ItemInfo> map = Map.of(
                1001, new CrawlerMain.ItemInfo(true, false, 300),
                3006, new CrawlerMain.ItemInfo(true, false, 1100),
                3031, new CrawlerMain.ItemInfo(false, true, 3400),
                3089, new CrawlerMain.ItemInfo(false, true, 3600),
                3157, new CrawlerMain.ItemInfo(false, true, 3000));

        CrawlerMain.Classified cls = CrawlerMain.classify(List.of(1001, 3006, 3031, 3089, 3157, 0), map);
        assertEquals(3006, cls.boots());
        assertEquals(List.of(3089, 3031, 3157), cls.completedItems());
        assertEquals(List.of(3031, 3089, 3157), cls.coreItems());
    }

    @Test
    void completedInOrderKeepsOrderAndExcludesBoots() {
        Map<Integer, CrawlerMain.ItemInfo> map = Map.of(
                1001, new CrawlerMain.ItemInfo(true, false, 300),
                3031, new CrawlerMain.ItemInfo(false, true, 3400),
                3089, new CrawlerMain.ItemInfo(false, true, 3600));

        List<Integer> inOrder = CrawlerMain.completedInOrder(List.of(1001, 3089, 3031, 3089), map);
        assertEquals(List.of(3089, 3031), inOrder);
    }

    // ---------- timeline tables (live win-chance data) ----------

    /** 10 players p1..p10: p1-p5 blue, p6-p10 red. Frame 0 at 0 s, frame 1 at 60 s. */
    private static Map<String, Integer> teams() {
        Map<String, Integer> s = new java.util.HashMap<>();
        for (int id = 1; id <= 10; id++) s.put("p" + id, id <= 5 ? 100 : 200);
        return s;
    }

    private static Map<Integer, CrawlerMain.ItemInfo> prices() {
        return Map.of(1001, new CrawlerMain.ItemInfo(true, false, 300), 1036, new CrawlerMain.ItemInfo(false, false, 350),
                3089, new CrawlerMain.ItemInfo(false, true, 3500));
    }

    private static com.fasterxml.jackson.databind.node.ObjectNode frame(int ts, int goldEach, int level, String eventsJson)
            throws Exception {
        var f = OM.createObjectNode().put("timestamp", ts);
        var pf = f.putObject("participantFrames");
        for (int id = 1; id <= 10; id++) {
            var p = pf.putObject(String.valueOf(id));
            p.put("totalGold", goldEach + id).put("currentGold", 50).put("xp", 100).put("level", level)
                    .put("minionsKilled", 2).put("jungleMinionsKilled", 1);
            p.putObject("position").put("x", 1000).put("y", 2000);
        }
        f.set("events", OM.readTree(eventsJson));
        return f;
    }

    private static com.fasterxml.jackson.databind.node.ObjectNode timeline(String... puuids) throws Exception {
        var tl = OM.createObjectNode();
        var parts = tl.putObject("metadata").putArray("participants");
        for (String p : puuids) parts.add(p);
        var frames = tl.putObject("info").put("frameInterval", 60_000).putArray("frames");
        frames.add(frame(0, 500, 1, "[]"));
        frames.add(frame(60_000, 800, 3, """
                [{"type":"ITEM_PURCHASED","timestamp":1000,"participantId":1,"itemId":1036},
                 {"type":"ITEM_PURCHASED","timestamp":2000,"participantId":1,"itemId":1036},
                 {"type":"ITEM_PURCHASED","timestamp":3000,"participantId":1,"itemId":1001},
                 {"type":"ITEM_UNDO","timestamp":4000,"participantId":1,"beforeId":1001,"afterId":0},
                 {"type":"ITEM_PURCHASED","timestamp":5000,"participantId":2,"itemId":1036},
                 {"type":"ITEM_SOLD","timestamp":6000,"participantId":2,"itemId":1036},
                 {"type":"CHAMPION_KILL","timestamp":30000,"killerId":2,"victimId":6,"assistingParticipantIds":[1,3],"bounty":300,"shutdownBounty":50},
                 {"type":"CHAMPION_KILL","timestamp":31000,"killerId":0,"victimId":3},
                 {"type":"BUILDING_KILL","timestamp":40000,"teamId":200,"buildingType":"TOWER_BUILDING","towerType":"OUTER_TURRET","laneType":"MID_LANE","killerId":2},
                 {"type":"TURRET_PLATE_DESTROYED","timestamp":41000,"teamId":100,"laneType":"TOP_LANE","killerId":7},
                 {"type":"ELITE_MONSTER_KILL","timestamp":50000,"killerTeamId":200,"monsterType":"DRAGON","monsterSubType":"ELDER_DRAGON"},
                 {"type":"ELITE_MONSTER_KILL","timestamp":51000,"killerTeamId":100,"monsterType":"DRAGON","monsterSubType":"FIRE_DRAGON"},
                 {"type":"ELITE_MONSTER_KILL","timestamp":52000,"killerTeamId":100,"monsterType":"HORDE"},
                 {"type":"WARD_PLACED","timestamp":53000,"creatorId":1}]"""));
        return tl;
    }

    private static CrawlerMain.PlayerFrame at(CrawlerMain.Timeline t, int frame, int pid) {
        return t.frames().stream().filter(f -> f.frame() == frame && f.participantId() == pid).findFirst().orElseThrow();
    }

    @Test
    void parseTimelineTablesRebuildsKdaItemsAndSnapshotsEveryPlayerEveryMinute() throws Exception {
        CrawlerMain.Timeline t = CrawlerMain.parseTimelineTables(
                timeline("p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8", "p9", "p10"), teams(), prices());
        assertNotNull(t);
        assertEquals(60_000, t.intervalMs());
        assertEquals(2, t.frameCount());
        assertEquals(20, t.frames().size()); // 2 minutes x 10 players
        assertEquals(10, t.players().size());

        CrawlerMain.PlayerFrame p1 = at(t, 1, 1);
        assertEquals(801, p1.totalGold());
        assertEquals(3, p1.level());
        assertEquals(3, p1.minions() + p1.jungle());
        assertEquals(1000, p1.posX());
        // p1 bought 2 x 1036, bought and undid 1001: two 350 gold items
        assertEquals(List.of(1036, 1036), p1.items());
        assertEquals(700, p1.itemGold());
        assertEquals(1, p1.assists());
        // p2 bought and sold the same item
        assertEquals(List.of(), at(t, 1, 2).items());
        assertEquals(0, at(t, 1, 2).itemGold());
        assertEquals(1, at(t, 1, 2).kills());
        assertEquals(1, at(t, 1, 6).deaths());
        assertEquals(1, at(t, 1, 3).deaths()); // executed: no killer, still a death
        // minute 0 has no events yet
        assertEquals(0, at(t, 0, 2).kills());
        assertEquals(List.of(), at(t, 0, 1).items());
    }

    @Test
    void parseTimelineTablesSavesEventsWithTheTeamThatGainedThem() throws Exception {
        CrawlerMain.Timeline t = CrawlerMain.parseTimelineTables(
                timeline("p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8", "p9", "p10"), teams(), prices());
        assertNotNull(t);
        assertEquals(7, t.events().size()); // items and the ward are not events

        CrawlerMain.TlEvent kill = t.events().get(0);
        assertEquals("CHAMPION_KILL", kill.type());
        assertEquals(100, kill.team());
        assertEquals(2, kill.killer());
        assertEquals(6, kill.victim());
        assertEquals(List.of(1, 3), kill.assists());
        assertEquals(350, kill.bounty());
        assertEquals(200, t.events().get(1).team()); // execute: gained by the victim's enemy

        CrawlerMain.TlEvent tower = t.events().get(2);
        assertEquals("TOWER_BUILDING/OUTER_TURRET", tower.subtype());
        assertEquals("MID_LANE", tower.lane());
        assertEquals(100, tower.team()); // Riot gives the team that LOST it (200)
        assertEquals(200, t.events().get(3).team()); // plate of team 100 destroyed -> gained by 200
        assertEquals("ELDER_DRAGON", t.events().get(4).subtype());
        assertEquals(200, t.events().get(4).team());
        assertEquals("FIRE_DRAGON", t.events().get(5).subtype());
        assertEquals("HORDE", t.events().get(6).subtype());
    }

    @Test
    void parseTimelineTablesNeedsAllTenPlayers() throws Exception {
        assertNull(CrawlerMain.parseTimelineTables(
                timeline("p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8", "p9", "stranger"), teams(), prices()));
    }
}
