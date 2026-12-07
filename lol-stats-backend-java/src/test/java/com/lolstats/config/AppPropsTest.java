package com.lolstats.config;

import static org.junit.jupiter.api.Assertions.*;

import java.util.List;
import org.junit.jupiter.api.Test;

class AppPropsTest {

    @Test
    void limitsParsing() {
        AppProps props = new AppProps("jdbc:...", "user", "pass", "20:1000, 100:120000", "en_US", "https://ddragon",
                true, true, 2, 0.25, 20, 120, 100, 120);

        List<AppProps.Limit> limits = props.limits();
        assertEquals(2, limits.size());
        assertEquals(20, limits.get(0).max());
        assertEquals(1000, limits.get(0).windowMs());
        assertEquals(100, limits.get(1).max());
        assertEquals(120000, limits.get(1).windowMs());
    }
}
