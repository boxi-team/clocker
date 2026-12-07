package com.lolstats.web;

import static com.lolstats.common.Api.obj;
import static com.lolstats.common.Api.ok;

import com.lolstats.common.Api;
import com.lolstats.common.AppException;
import com.lolstats.common.Db;
import com.lolstats.common.Domain;
import com.lolstats.common.Q;
import com.lolstats.data.Catalog;
import com.lolstats.data.DDragonClient;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/v1/players/search")
public class PlayerSearchController {
    private final Db db;
    private final Catalog catalog;
    private final DDragonClient dd;

    public PlayerSearchController(Db db, Catalog catalog, DDragonClient dd) {
        this.db = db;
        this.catalog = catalog;
        this.dd = dd;
    }

    /**
     * GET /v1/players/search?region=euw1&q=Dac&limit=5 - search-as-you-type suggestions.
     * Only players already in our database (Riot has no prefix search), only the given region.
     */
    @GetMapping
    public ResponseEntity<Object> search(@RequestParam Map<String, String> query) {
        Q q = new Q(query);
        String region = q.oneOf("region", Domain.REGIONS, "euw1");
        String prefix = q.str("q", 16, "").trim().toLowerCase();
        int limit = q.integer("limit", 1, 10, 5);
        if (prefix.isEmpty()) return ResponseEntity.ok(ok(List.of(), obj("region", region, "q", prefix)));
        String version = catalog.latestPatch();
        if (version == null) throw AppException.dataNotReady();

        // Escape LIKE wildcards so "%" or "_" typed by the user match literally.
        String like = prefix.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%";
        List<Object> data = new ArrayList<>();
        for (Map<String, Object> r : db.rows(
                "SELECT game_name, tag_line, profile_icon_id, summoner_level FROM players "
                        + "WHERE region = ? AND lower(game_name) LIKE ? ORDER BY lower(game_name), tag_line LIMIT ?",
                region, like, limit)) {
            int icon = r.get("profile_icon_id") == null ? 0 : Db.i(r, "profile_icon_id");
            data.add(obj(
                    "gameName", r.get("game_name"),
                    "tagLine", r.get("tag_line"),
                    "summonerLevel", r.get("summoner_level"),
                    "profileIconUrl", dd.profileIconUrl(version, icon)));
        }
        return Api.cached(30, ok(data, obj("region", region, "q", prefix)));
    }
}
