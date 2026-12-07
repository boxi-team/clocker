package com.lolstats.data;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

/**
 * Skin rarity and store price (RP). Data Dragon has neither, so they come from Meraki Analytics
 * (cdn.merakianalytics.com), keyed by skin id (champion key * 1000 + skin num).
 * Best effort: on any failure the champion page simply shows no rarity/price.
 */
@Component
public class SkinShop {
    private static final Logger log = LoggerFactory.getLogger(SkinShop.class);
    private static final String BASE = "https://cdn.merakianalytics.com/riot/lol/resources/latest/en-US/champions/";
    private static final Duration TTL = Duration.ofHours(12);
    private static final Duration RETRY_AFTER_FAIL = Duration.ofMinutes(10);

    /** rarity: NoRarity, Epic, Legendary, Mythic, Ultimate, Transcendent, Exalted; cost: RP or null ("Special");
     *  availability: Available, Legacy, Rare, Limited, Upcoming. */
    public record SkinInfo(String rarity, Integer cost, String availability) {}

    /** A champion's skins by skin id, plus the champion's own store price (null when unknown). */
    public record Shop(Map<Integer, SkinInfo> skins, Integer blueEssence, Integer rp) {
        public static final Shop EMPTY = new Shop(Map.of(), null, null);
    }

    private record Entry(Shop shop, long expires) {}

    private final ObjectMapper om;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(4)).build();
    private final Map<String, Entry> cache = new ConcurrentHashMap<>();

    public SkinShop(ObjectMapper om) {
        this.om = om;
    }

    /** Skins and price of a champion by Data Dragon id ("Ahri", "MonkeyKing"); empty if unavailable. */
    public Shop shop(String championId) {
        Entry e = cache.get(championId);
        long now = System.currentTimeMillis();
        if (e != null && e.expires() > now) return e.shop();
        try {
            HttpResponse<String> res = http.send(
                    HttpRequest.newBuilder(URI.create(BASE + championId + ".json")).timeout(Duration.ofSeconds(6)).GET().build(),
                    HttpResponse.BodyHandlers.ofString());
            if (res.statusCode() / 100 != 2) throw new IllegalStateException("HTTP " + res.statusCode());
            JsonNode root = om.readTree(res.body());
            Map<Integer, SkinInfo> out = new HashMap<>();
            for (JsonNode sk : root.path("skins")) {
                JsonNode cost = sk.path("cost");
                out.put(sk.path("id").asInt(), new SkinInfo(
                        sk.path("rarity").asText(null),
                        cost.isNumber() ? cost.asInt() : null,
                        sk.path("availability").asText(null)));
            }
            JsonNode price = root.path("price");
            Shop shop = new Shop(Map.copyOf(out),
                    price.path("blueEssence").isNumber() ? price.path("blueEssence").asInt() : null,
                    price.path("rp").isNumber() ? price.path("rp").asInt() : null);
            cache.put(championId, new Entry(shop, now + TTL.toMillis()));
            return shop;
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            return Shop.EMPTY;
        } catch (Exception ex) {
            log.warn("Skin prices unavailable for {}: {}", championId, ex.toString());
            Shop keep = e != null ? e.shop() : Shop.EMPTY;   // stale data beats none
            cache.put(championId, new Entry(keep, now + RETRY_AFTER_FAIL.toMillis()));
            return keep;
        }
    }
}
