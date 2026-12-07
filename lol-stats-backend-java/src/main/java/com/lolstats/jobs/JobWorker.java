package com.lolstats.jobs;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.lolstats.common.AppException;
import com.lolstats.config.AppProps;
import com.lolstats.ingest.CrawlService;
import com.lolstats.ingest.CrawlService.CrawlPayload;
import com.lolstats.ingest.LeaderboardService;
import com.lolstats.ingest.PlayerRow;
import com.lolstats.ingest.PlayerService;
import java.util.ArrayList;
import java.util.List;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.SmartLifecycle;
import org.springframework.stereotype.Component;

/** Polls the jobs table and runs queued jobs on a small thread pool. */
@Component
public class JobWorker implements SmartLifecycle {
    private static final Logger log = LoggerFactory.getLogger(JobWorker.class);

    private final JobService jobs;
    private final PlayerService players;
    private final CrawlService crawl;
    private final LeaderboardService leaderboard;
    private final AppProps props;
    private final ObjectMapper om;
    private final List<Thread> threads = new ArrayList<>();
    private final String worker = hostName();
    private volatile boolean running;

    public JobWorker(JobService jobs, PlayerService players, CrawlService crawl, LeaderboardService leaderboard,
                     AppProps props, ObjectMapper om) {
        this.jobs = jobs;
        this.players = players;
        this.crawl = crawl;
        this.leaderboard = leaderboard;
        this.props = props;
        this.om = om;
    }

    @Override
    public void start() {
        if (!props.enableWorker()) return;
        jobs.failInterrupted(worker);
        running = true;
        for (int i = 0; i < props.workerConcurrency(); i++) {
            Thread t = new Thread(this::loop, "job-worker-" + i);
            t.start();
            threads.add(t);
        }
    }

    private static String hostName() {
        try {
            return java.net.InetAddress.getLocalHost().getHostName();
        } catch (java.net.UnknownHostException e) {
            return "unknown-host";
        }
    }

    @Override
    public void stop() {
        running = false;
        threads.forEach(Thread::interrupt);
        for (Thread t : threads) {
            try {
                t.join(5000);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        }
        threads.clear();
    }

    @Override
    public boolean isRunning() {
        return running;
    }

    private void loop() {
        while (running) {
            try {
                JobRow job = jobs.claim(worker);
                if (job != null) work(job);
                else Thread.sleep(1000);
            } catch (InterruptedException e) {
                return;
            } catch (Exception e) {
                log.error("job worker error", e);
                try {
                    Thread.sleep(1000);
                } catch (InterruptedException ie) {
                    return;
                }
            }
        }
    }

    private void work(JobRow job) {
        Progress progress = (done, total) -> jobs.progress(job.id(), done, total);
        try {
            jobs.succeed(job.id(), run(job, progress));
        } catch (Exception e) {
            log.error("job {} ({}) failed", job.id(), job.type(), e);
            // Job errors are public (GET /v1/jobs/{id}): only our own AppException messages are shown, never internals
            // such as SQL or network errors (those stay in the log above).
            jobs.fail(job.id(), e instanceof AppException ae ? ae.getMessage() : "Internal error while running the job");
        }
    }

    private Object run(JobRow job, Progress progress) throws Exception {
        switch (job.type()) {
            case "player_refresh": {
                String puuid = job.payload().path("puuid").asText();
                boolean skipProfile = job.payload().path("skipProfile").asBoolean(false);
                PlayerRow player = players.getPlayerByPuuid(puuid);
                if (player == null) throw new IllegalStateException("player vanished");
                // Re-read name, level and ranks from Riot (skipped right after the profile was just fetched).
                if (!skipProfile) players.fetchAndStorePlayer(player.region(), player.gameName(), player.tagLine());
                return players.importPlayerMatches(puuid, progress);
            }
            case "crawl":
                return crawl.crawlLadder(om.treeToValue(job.payload(), CrawlPayload.class), progress);
            case "leaderboard":
                return leaderboard.refresh(job.payload().path("region").asText(), progress);
            default:
                throw new IllegalStateException("unknown job type " + job.type());
        }
    }
}