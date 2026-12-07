package com.lolstats.config;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

/** Inbound limit per IP per minute (fixed window). */
@Component
public class RateLimitFilter extends OncePerRequestFilter {
    /** Requests per minute per IP on the endpoints where passwords or codes can be guessed (on top of the general limit). */
    static final int AUTH_LIMIT = 10;
    // Not /me or /logout: those run on every page load and would lock out a whole school or office behind one IP.
    private static final java.util.Set<String> GUESSABLE = java.util.Set.of(
            "/v1/auth/login", "/v1/auth/register", "/v1/auth/verify-email", "/v1/auth/resend-code");

    private final IpWindows windows = new IpWindows();
    private final IpWindows authWindows = new IpWindows();
    private final AppProps props;
    private final ObjectMapper om;

    public RateLimitFilter(AppProps props, ObjectMapper om) {
        this.props = props;
        this.om = om;
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        return "OPTIONS".equalsIgnoreCase(request.getMethod());
    }

    @Override
    protected void doFilterInternal(HttpServletRequest req, HttpServletResponse res, FilterChain chain)
            throws ServletException, IOException {
        long now = System.currentTimeMillis();
        String ip = req.getRemoteAddr();
        long retryAfterSec = windows.hit(ip, props.inboundRateLimit(), now);
        if (retryAfterSec == 0 && GUESSABLE.contains(req.getRequestURI())) {
            retryAfterSec = authWindows.hit(ip, AUTH_LIMIT, now);
        }
        if (retryAfterSec > 0) {
            res.setStatus(429);
            res.setHeader("Retry-After", String.valueOf(retryAfterSec));
            res.setContentType("application/json");
            Map<String, Object> err = new LinkedHashMap<>();
            err.put("code", "RATE_LIMITED");
            err.put("message", "Too many requests");
            om.writeValue(res.getOutputStream(), Map.of("error", err));
            return;
        }
        chain.doFilter(req, res);
    }
}
