package com.lolstats.config;

import static org.junit.jupiter.api.Assertions.*;

import com.lolstats.common.AppException;
import com.lolstats.common.ErrorCode;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

class RiotLookupLimitTest {
    @AfterEach
    void clear() {
        RequestContextHolder.resetRequestAttributes();
    }

    private static void from(String ip) {
        MockHttpServletRequest req = new MockHttpServletRequest();
        req.setRemoteAddr(ip);
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(req));
    }

    @Test
    void blocksAnIpAfterItsLookupsButNotOthers() {
        RiotLookupLimit limit = new RiotLookupLimit();
        from("10.1.1.1");
        for (int i = 0; i < RiotLookupLimit.PER_MINUTE; i++) limit.check();
        AppException e = assertThrows(AppException.class, limit::check);
        assertEquals(ErrorCode.RATE_LIMITED, e.code());
        assertNotNull(e.retryAfter());

        from("10.1.1.2");
        assertDoesNotThrow(limit::check);
    }

    @Test
    void outsideARequestItDoesNothing() {
        RiotLookupLimit limit = new RiotLookupLimit();
        for (int i = 0; i < 50; i++) assertDoesNotThrow(limit::check);
    }
}
