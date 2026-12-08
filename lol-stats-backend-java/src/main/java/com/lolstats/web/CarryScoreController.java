package com.lolstats.web;

import static com.lolstats.common.Api.obj;
import static com.lolstats.common.Api.ok;

import com.lolstats.common.Api;
import com.lolstats.common.AppException;
import com.lolstats.common.Domain;
import com.lolstats.common.ErrorCode;
import com.lolstats.common.Q;
import com.lolstats.ingest.PlayerRow;
import com.lolstats.ingest.PlayerService;
import com.lolstats.score.CarryScoreService;
import java.util.List;
import java.util.Map;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** Carry score endpoints (KAN-168): per match, and a player's average. */
@RestController
@RequestMapping("/v1")
public class CarryScoreController {
    private final CarryScoreService carry;
    private final PlayerService players;

    public CarryScoreController(CarryScoreService carry, PlayerService players) {
        this.carry = carry;
        this.players = players;
    }

    /** GET /v1/matches/{region}/{matchId}/carry-score - the 10 players of a stored match, with place and MVP. */
    @GetMapping("/matches/{region}/{matchId}/carry-score")
    public ResponseEntity<Object> match(@PathVariable String region, @PathVariable String matchId) {
        Q q = new Q(Map.of("region", region, "matchId", matchId));
        String reg = q.oneOf("region", Domain.REGIONS, null);
        String id = q.regex("matchId", "^[A-Z0-9]+_\\d+$", null);
        if (!reg.equals(Domain.regionFromMatchId(id))) {
            throw AppException.invalidMessage("Match id " + id + " does not belong to region " + reg);
        }
        List<Map<String, Object>> scores = carry.scoreMatch(id);
        if (scores.isEmpty()) {
            throw AppException.notFound(ErrorCode.MATCH_NOT_FOUND, "Match " + id + " is not stored yet; open it first");
        }
        return Api.cached(300, ok(scores, obj("matchId", id)));
    }

    /**
     * GET /v1/players/{region}/{gameName}/{tagLine}/carry-score?queue=ranked_solo&count=20 - the player's average
     * carry score over their last matches, per role, and the score of each match.
     */
    @GetMapping("/players/{region}/{gameName}/{tagLine}/carry-score")
    public Object player(@PathVariable String region, @PathVariable String gameName, @PathVariable String tagLine,
                         @RequestParam Map<String, String> query) {
        Q who = new Q(Map.of("region", region, "gameName", gameName, "tagLine", tagLine));
        PlayerRow player = players.findPlayer(who.oneOf("region", Domain.REGIONS, null),
                who.str("gameName", 16, null), who.str("tagLine", 5, null));
        if (player == null) {
            throw AppException.notFound(ErrorCode.PLAYER_NOT_FOUND, "Player not loaded yet; open the profile first");
        }
        Q q = new Q(query);
        String queue = q.oneOf("queue", Domain.QUEUE_NAMES, "ranked_solo");
        int count = q.integer("count", 1, 100, 20);
        return ok(carry.playerSummary(player.puuid(), List.of(Domain.queue(queue).id()), count),
                obj("queue", queue, "count", count));
    }
}