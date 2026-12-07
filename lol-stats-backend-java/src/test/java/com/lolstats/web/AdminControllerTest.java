package com.lolstats.web;

import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.lolstats.common.GlobalExceptionHandler;
import com.lolstats.config.AppProps;
import com.lolstats.data.SyncService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class AdminControllerTest {
    private AppProps props;
    private SyncService sync;
    private MockMvc mvc;

    @BeforeEach
    void setUp() {
        props = new AppProps("secret-token", "", "", "", "en_US", "", true, true, 2, 0.25, 20, 120, 100, 120);
        sync = mock(SyncService.class);

        AdminController controller = new AdminController(props, sync);
        mvc = MockMvcBuilders.standaloneSetup(controller)
                .setControllerAdvice(new GlobalExceptionHandler())
                .build();
    }

    @Test
    void syncRejectsUnauthorizedWhenTokenMissingOrWrong() throws Exception {
        mvc.perform(post("/v1/admin/sync"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.error.code").value("UNAUTHORIZED"));

        mvc.perform(post("/v1/admin/sync").header("x-admin-token", "wrong-token"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.error.code").value("UNAUTHORIZED"));
    }

    @Test
    void syncSucceedsWithValidToken() throws Exception {
        when(sync.syncChampions(false, null)).thenReturn(new SyncService.SyncResult("14.23.1", true, 160));

        mvc.perform(post("/v1/admin/sync").header("x-admin-token", "secret-token"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.patch").value("14.23.1"))
                .andExpect(jsonPath("$.data.synced").value(true));
    }
}
