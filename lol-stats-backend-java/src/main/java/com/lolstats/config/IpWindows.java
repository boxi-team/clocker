package com.lolstats.config;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/** Fixed one-minute request counters per client IP. */
public final class IpWindows {
    static final long WINDOW_MS = 60_000;

    private static final class Window {
        long start;
        int count;
    }

    private final Map<String, Window> windows = new ConcurrentHashMap<>();

    /** Counts one request of {@code ip}; 0 if it is within {@code max} this minute, else seconds until the window resets. */
    public long hit(String ip, int max, long now) {
        Window w = windows.computeIfAbsent(ip, k -> new Window());
        int count;
        long retryAfterSec;
        synchronized (w) {
            if (now - w.start >= WINDOW_MS) {
                w.start = now;
                w.count = 0;
            }
            count = ++w.count;
            retryAfterSec = Math.max(1, (WINDOW_MS - (now - w.start)) / 1000);
        }
        if (windows.size() > 10_000) windows.entrySet().removeIf(e -> now - e.getValue().start >= WINDOW_MS);
        return count > max ? retryAfterSec : 0;
    }
}
