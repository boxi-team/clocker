package com.lolstats.web;

import static com.lolstats.common.Api.obj;

import com.lolstats.common.AppException;
import com.lolstats.common.ErrorCode;
import com.lolstats.common.Q;
import com.lolstats.config.AppProps;
import com.lolstats.data.SyncService;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.List;
import java.util.Map;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** Admin endpoints, protected by the x-admin-token header. */
@RestController
@RequestMapping("/v1/admin")
public class AdminController {
    private final AppProps props;
    private final SyncService sync;

    public AdminController(AppProps props, SyncService sync) {
        this.props = props;
        this.sync = sync;
    }

    private void requireAdmin(String token) {
        String expected = props.adminToken();
        // Constant-time compare, so response timing does not leak how much of the token was right.
        if (expected.isEmpty() || token == null || !MessageDigest.isEqual(
                token.getBytes(StandardCharsets.UTF_8), expected.getBytes(StandardCharsets.UTF_8))) {
            throw new AppException(401, ErrorCode.UNAUTHORIZED, "Missing or invalid x-admin-token");
        }
    }

    @PostMapping("/sync")
    public Object sync(@RequestHeader(value = "x-admin-token", required = false) String token,
                       @RequestParam Map<String, String> query) {
        requireAdmin(token);
        Q q = new Q(query);
        boolean force = q.oneOf("force", List.of("true", "false"), "false").equals("true");
        String version = q.regex("version", "^\\d+\\.\\d+\\.\\d+$", null); // e.g. 16.21.1, to back-fill an older patch
        return obj("data", sync.syncChampions(force, version));
    }
}
