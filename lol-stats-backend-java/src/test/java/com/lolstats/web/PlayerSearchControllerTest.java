package com.lolstats.web;

import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.lolstats.common.Db;
import com.lolstats.common.GlobalExceptionHandler;
import com.lolstats.data.Catalog;
import com.lolstats.data.DDragonClient;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class PlayerSearchControllerTest {
    private Db db;
    private MockMvc mvc;

    @BeforeEach
    void setUp() {
        db = mock(Db.class);
        Catalog catalog = mock(Catalog.class);
        DDragonClient dd = mock(DDragonClient.class);
        when(catalog.latestPatch()).thenReturn("16.23.1");
        when(dd.profileIconUrl(anyString(), anyInt())).thenReturn("icon.png");
        mvc = MockMvcBuilders.standaloneSetup(new PlayerSearchController(db, catalog, dd))
                .setControllerAdvice(new GlobalExceptionHandler()).build();
    }

    @Test
    void escapesLikeWildcardsSoTheyMatchLiterally() throws Exception {
        when(db.rows(anyString(), any(), any(), any())).thenReturn(List.of());
        mvc.perform(get("/v1/players/search").param("region", "euw1").param("q", "A_b%")).andExpect(status().isOk());
        verify(db).rows(contains("LIKE ?"), eq("euw1"), eq("a\\_b\\%%"), eq(5));
    }

    @Test
    void returnsPlayersOfTheRegion() throws Exception {
        when(db.rows(anyString(), any(), any(), any())).thenReturn(List.of(
                Map.of("game_name", "Caps", "tag_line", "G2", "profile_icon_id", 588, "summoner_level", 750)));
        mvc.perform(get("/v1/players/search").param("region", "euw1").param("q", "ca").param("limit", "3"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0].gameName").value("Caps"))
                .andExpect(jsonPath("$.data[0].tagLine").value("G2"));
        verify(db).rows(anyString(), eq("euw1"), eq("ca%"), eq(3));
    }

    @Test
    void emptyQueryDoesNotTouchTheDatabase() throws Exception {
        mvc.perform(get("/v1/players/search").param("q", "  ")).andExpect(status().isOk())
                .andExpect(jsonPath("$.data").isEmpty());
        verifyNoInteractions(db);
    }

    @Test
    void limitAboveTenIsRejected() throws Exception {
        mvc.perform(get("/v1/players/search").param("q", "ca").param("limit", "11"))
                .andExpect(status().isBadRequest());
    }
}
