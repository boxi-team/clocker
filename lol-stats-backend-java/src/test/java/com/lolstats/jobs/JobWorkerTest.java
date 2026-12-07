package com.lolstats.jobs;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.lolstats.config.AppProps;
import com.lolstats.ingest.PlayerService;
import org.junit.jupiter.api.Test;

class JobWorkerTest {
    @Test
    void workerDoesNotStartWhenDisabled() {
        JobService jobs = mock(JobService.class);
        PlayerService players = mock(PlayerService.class);
        AppProps props = new AppProps("", "", "", "", "en_US", "", true, false, 1, 0.25, 20, 120, 100, 120);

        JobWorker worker = new JobWorker(jobs, players, props);
        worker.start();
        assertFalse(worker.isRunning());
        verify(jobs, never()).failInterrupted(anyString());
        worker.stop();
    }

    @Test
    void workerStartsAndStopsWhenEnabled() {
        JobService jobs = mock(JobService.class);
        PlayerService players = mock(PlayerService.class);
        AppProps props = new AppProps("", "", "", "", "en_US", "", true, true, 1, 0.25, 20, 120, 100, 120);

        JobWorker worker = new JobWorker(jobs, players, props);
        worker.start();
        assertTrue(worker.isRunning());
        verify(jobs).failInterrupted(anyString());

        worker.stop();
        assertFalse(worker.isRunning());
    }
}
