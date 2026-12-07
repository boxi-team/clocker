package com.lolstats.config;

import com.lolstats.common.AppException;
import com.lolstats.common.ErrorCode;
import org.springframework.stereotype.Component;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

/**
 * Per-IP limit on requests that make the server call Riot for something it has not stored yet (unknown player,
 * live game, unknown match). The Riot key is shared by the whole site (100 calls / 2 min on a personal key), so
 * without this one visitor looping over random names would use it up for everyone.
 */
@Component
public class RiotLookupLimit {
    /** Riot lookups per minute per IP. A normal visitor searches a few players a minute. */
    static final int PER_MINUTE = 10;

    private final IpWindows windows = new IpWindows();

    /** Throws 429 RATE_LIMITED when the calling IP has used its lookups for this minute. Outside a request: no-op. */
    public void check() {
        if (!(RequestContextHolder.getRequestAttributes() instanceof ServletRequestAttributes attrs)) return;
        long wait = windows.hit(attrs.getRequest().getRemoteAddr(), PER_MINUTE, System.currentTimeMillis());
        if (wait > 0) {
            throw new AppException(429, ErrorCode.RATE_LIMITED,
                    "Too many new lookups. Try again in " + wait + " seconds.", null, (int) wait);
        }
    }
}
