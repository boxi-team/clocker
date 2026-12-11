# boxi.gg

**Version 0.1.0** · League of Legends stats site in the style of op.gg / u.gg: player profiles, match history,
live games, champion pages, tier list, recommended builds, matchups and leaderboards.

| Part | Stack | Folder |
|---|---|---|
| **Frontend** (website) | React 19, Vite 7, Tailwind CSS 4, `lucide-react` icons | `frontend/` |
| **Backend** (REST API) | Java 17, Spring Boot 3.5, PostgreSQL (Supabase), Flyway, Gradle | `lol-stats-backend-java/` |
| **Crawler** (match importer and daily leaderboard, runs 24/7 on Railway) | Java 17, plain JDBC + Jackson | `crawler/` |

The backend computes every statistic (win / pick / ban rates, builds, matchups, tier list) from ranked matches
imported from the Riot API. Static data (champions, items, runes, summoner spells) comes from Data Dragon.

---

## Team

5 people. **The team lead makes the final decision** on scope, design and architecture when the team does not agree.
Each area has one owner who decides day to day; open questions go to the team lead.

| Area | Owner |
|---|---|
| Frontend, UI/UX, design system, overall decisions | Team lead |
| Desktop app (ow-electron, Overwolf) | Desktop owner |
| Local game integration and overlays | Integration owner |
| Backend and database | Backend owner |
| Testing, CI and demo | QA owner |

---

## What is in 0.1.0

### Website
| Page | Description |
|---|---|
| **Home** | Riot ID + region search with suggestions, meta snapshot, tier list / live games / top players panels |
| **Profile** | Solo/flex rank, top champions, match history (ranked and normals, all 10 players per match), *Update* and *Load more* |
| **Live Game** | Active game of any player: both teams, roles, ranks, season win rate, spells, full rune pages |
| **Champions** | Grid with search and tag filter, *Tier list* cards (S+/S/A) and a sortable *Table* view |
| **Champion detail** | Build (runes, spells, boots, items, item order, skill order, starting items), matchups, abilities, base stats, skins |
| **Leaderboard** | Top players per region and tier |
| **Account** | Email sign-up with a 6-digit verification code, login, linked Riot account (saved on the server) |
| **Themes** | Dark plus 4 light themes |

### Hardening done for 0.1.0
- Rate limits: 120 requests per minute per IP, 10 per minute on login / register / code endpoints, and 10 new
  Riot lookups per minute per IP, so one visitor cannot use up the shared Riot key.
- "Load more" has a per-player cooldown; atomic verification-code attempts; no email enumeration; constant-time admin token check.
- Background jobs are owned per machine, so restarting one backend no longer fails the jobs of another one (shared database).
- Internal errors are never shown to users; tier list and build results are cached in memory for 60 seconds.
- Pick rate per role uses the number of matches (it was half the real value); the tier list no longer hides low win rates.
- 195 backend tests.

---

## Repository structure

```
frontend/                       website (React + Vite)
  src/pages/                    Home, Profile, LiveGame, Champions, ChampionDetail, Leaderboard, Auth, LinkRiot
  src/components/               Navbar, SearchSuggest, MatchCard, RegionSelect, Logo, ui (Glass, Tile, RankBadge…)
  src/components/champion/      BuildSection, MatchupsSection, AbilitiesSection, StatsSection, skins/SkinAccordion
  src/hooks/                    useUrl (mini router), useRequest, useAsync, useAuth
  src/services/                 riotService.js (all backend calls), authService.js
  src/themes/                   dark.css + one file per light theme
  src/lib/constants.js          tiers, roles, regions, labels

lol-stats-backend-java/         REST API
  src/main/java/com/lolstats/
    auth/     email accounts, sessions, verification mails
    config/   settings, CORS, rate limits (per IP, auth, Riot lookups)
    common/   errors, validation (Q), Db helper, domain constants
    data/     Catalog, Data Dragon client, static data sync
    riot/     Riot API client with a sliding-window limiter and retries
    ingest/   match import, players, items, ladder crawl, leaderboard
    jobs/     job queue (jobs table) + worker threads
    live/     live games (spectator API)
    query/    analytics SQL (champions, tier list, players), patch diff
    web/      REST controllers
  src/main/resources/db/migration   Flyway migrations V1–V9

crawler/                        standalone match importer and leaderboard, deployed on Railway
```

---

## Requirements

- Node.js `^20.19` or `>=22.12`
- JDK 17+
- Access to the team's **Supabase** project (the shared PostgreSQL database)
- A Riot API key from https://developer.riotgames.com (Personal key: same limits as the dev key, but it does not expire)

---

## Quick start

### 1. Database (Supabase)

The database is a PostgreSQL instance on **Supabase**, **shared** by the whole team: everyone sees the same matches,
players and statistics. No local database is needed.

Connection details: Supabase → *Project Settings → Database → Connection string*. JDBC format:

```
DB_URL=jdbc:postgresql://<HOST>:<PORT>/postgres?sslmode=require
DB_USER=<user>
DB_PASSWORD=<database password>
```

| Type | Host / port | User | When |
|---|---|---|---|
| Direct | `db.<ref>.supabase.co:5432` | `postgres` | Works if your network supports IPv6 |
| **Session pooler** | `aws-0-<region>.pooler.supabase.com:5432` | `postgres.<ref>` | Recommended for this backend |
| Transaction pooler | `...pooler.supabase.com:6543` | `postgres.<ref>` | **Do not use**: it breaks Flyway and prepared statements |

Rules for the shared database:
- **Never commit a password or key.** Copy `lol-stats-backend-java/.env.example` to `.env` (it is in `.gitignore`); the backend reads it automatically.
- Flyway applies new migrations on start, **for everyone at once**. Tell the team before you push a new migration.
- Flyway validates applied migrations on start (`validate-on-migrate: true`): **never edit a migration that is already applied**, add a new one.
- The backend's `jobs` table holds only player refreshes; any backend on the shared database may run them. Crawls and the leaderboard are in `crawler_jobs`, run only by the crawler.

### 2. Backend

```bash
cd lol-stats-backend-java
cp .env.example .env           # then fill in DB_*, RIOT_API_KEY, ADMIN_TOKEN
./gradlew bootRun              # http://localhost:3000
```

On boot (and then hourly) the app syncs static data from Data Dragon. Manual sync:

```bash
curl -X POST localhost:3000/v1/admin/sync -H "x-admin-token: <ADMIN_TOKEN>"
```

### 3. Statistics data

Champion stats and the tier list need matches in the database. They come from:
- the **crawler** on Railway (continuous import, see below);

Matches of every player searched on the site are imported automatically.

### 4. Frontend

```bash
cd frontend
npm install
npm run dev                    # http://localhost:5173
```

The frontend calls `http://localhost:3000` by default; set `VITE_API_URL` for another backend.

**Production build:** `VITE_API_URL` is baked in at build time, so always set it to the public backend URL:

```bash
VITE_API_URL=https://api.example.com npm run build   # output in dist/, served as static files
npm run preview                                     # local check of the built site
```

### 5. Crawler

```bash
cp crawler/.env.example crawler/.env    # DB_*, RIOT_API_KEY, PATCH_LATEST, CRAWL_QUOTAS…
./gradlew :crawler:run
```

- It works from the `crawler_jobs` table (created by the backend's migration V10: start the backend once before the first crawler run). One job at a time, highest priority first:
  - `matches` (priority 0): one tier on every platform of `CRAWL_QUOTAS`. When none is left, the crawler queues a new round, one job per tier.
  - `leaderboard` (priority 10): top `LEADERBOARD_SIZE` players per tier of one region of `LEADERBOARD_REGIONS`. Queued every day at `LEADERBOARD_TIME` (default `23:30`, Romania time), and on start if that run was missed. It runs as soon as the current tier finishes.
  - `frames` (queued by hand): downloads timelines of stored ranked matches that have no timeline rows yet, newest first, one Riot call each. `INSERT INTO crawler_jobs (type, payload, priority) VALUES ('frames', '{"limit": 5000}', 1);`
- **Live win-chance data:** every timeline the crawler downloads is also saved raw, per player per minute: `match_timeline_frames` (gold, xp, level, cs, kills/deaths/assists, inventory and item gold, position), `match_timeline_events` (kills, dragons, baron, grubs, herald, atakhan, towers, inhibitors, plates, soul, feats, game end, with the team that gained them), `match_timeline_participants` (player number to puuid and team) and `match_timeline_meta` (frame count, surrender flags). Needs migration V14: start the backend once first; until then the crawler skips them and says so on start. Raise `TIMELINE_SAMPLE_RATE` (up to `1.0`) to collect faster; each timeline is one extra Riot call.
- **`PATCH_LATEST`** (for example `16.23`): matches of other patches are skipped. **Update it on Railway at every new patch**, otherwise the crawler runs without saving anything.
- The crawler has its own copy of the import logic (`MatchIngestService` / `ItemService`). A schema or import-rule change must be made **in both places**.
- It shares the Riot key's rate limit if it uses the same key as the backend.

---

## Backend configuration (environment variables)

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `DB_URL` / `DB_USER` / `DB_PASSWORD` | local Postgres | Database connection (Supabase, see above) |
| `ADMIN_TOKEN` | empty (admin routes disabled) | `x-admin-token` header for `POST /v1/admin/*` |
| `RIOT_API_KEY` | empty | Riot key. Stays on the server; never sent to the browser or the desktop app |
| `RIOT_RATE_LIMITS` | `20:1000,100:120000` | Riot limits per host as `max:windowMs` pairs (Personal / dev key) |
| `DDRAGON_LOCALE` | `en_US` | Language of champion text |
| `ENABLE_CRON` | `true` | Data Dragon sync on boot and hourly |
| `ENABLE_WORKER` / `WORKER_CONCURRENCY` | `true` / `2` | Background job worker. On restart it only fails the interrupted jobs of its own machine |
| `TIMELINE_SAMPLE_RATE` | `0.25` | Share of matches that also fetch the timeline (skill order, starting items, and the per-minute frames for the live win-chance model) |
| `FIRST_IMPORT_COUNT` | `20` | Matches imported per queue the first time a player is searched |
| `REFRESH_COOLDOWN_SECONDS` | `120` | Minimum time between two refreshes, and between two "Load more" imports, of the same player |
| `LOW_SAMPLE_GAMES` | `100` | Rows with fewer games are flagged `lowSample` |
| `INBOUND_RATE_LIMIT` | `120` | Requests per minute per IP (login, register, verify-email and resend-code: additionally 10 per minute) |
| `FORWARD_HEADERS` | `native` | Behind a proxy, read the client IP from `X-Forwarded-For`. `none` disables it |
| `MAIL_HOST` / `MAIL_PORT` | empty / `587` | SMTP server for verification codes. Without `MAIL_HOST` the code is only written to the log |
| `MAIL_USER` / `MAIL_PASSWORD` / `MAIL_FROM` | empty | SMTP login and sender. Keep them in `.env`, never in a commit |
| `MAIL_REQUIRED` | `false` | `true` in production: the app refuses to start without `MAIL_HOST` |
| `RIOT_BASE_URL` | empty | Tests only: redirects Riot requests |

Frontend: `VITE_API_URL` (default `http://localhost:3000`).

---

## API

All routes are under `/v1`. Spec: `lol-stats-backend-java/docs/openapi.yaml`.

| Method | Path |
|---|---|
| GET | `/health`, `/patches`, `/patches/latest`, `/patches/{version}`, `/items`, `/runes`, `/summoner-spells` |
| GET | `/champions`, `/champions/{idOrKey}`, `/champions/{idOrKey}/full`, `/stats`, `/builds` (`?vs=`), `/matchups` |
| GET | `/tier-list`, `/leaderboard` |
| GET | `/players/search` (search as you type) |
| GET | `/players/{region}/{gameName}/{tagLine}` and `/matches`, `/stats`, `/champions`, `/champions/{idOrKey}`, `/live` |
| POST | `/players/{region}/{gameName}/{tagLine}/refresh`, `/matches/older` |
| GET | `/live/featured`, `/matches/{region}/{matchId}`, `/jobs/{jobId}` |
| POST | `/auth/register`, `/auth/verify-email`, `/auth/resend-code`, `/auth/login`, `/auth/logout` |
| GET / PUT | `/auth/me`, `/auth/riot-account` (`Authorization: Bearer <token>`) |
| POST | `/admin/sync` (`x-admin-token`) |

Conventions:
- Success: `{ "data": ..., "meta": {...} }`. Error: `{ "error": { "code", "message", "details?" } }`.
- Rates (`winRate`, `pickRate`, `banRate`) are fractions between 0 and 1.
- Analytics filters: `patch`, `tier`, `queue`, `region`, `role`.
- Empty filters return empty structures (`games: 0`, `recommended: null`), not errors.
- `429` responses carry a `Retry-After` header.

---

## How the statistics are computed

- **Tier list score:** lower bound of the 95% Wilson interval of the win rate, so champions with few games do not outrank well-sampled ones. S/A/B/C/D letters come from the score percentile.
- **Pick rate:** games / matches in the filter, for the champion overall and per role.
- **Builds:** the most played option is recommended; alternatives (max 2) need at least `max(50, 5% of games)` games.
- **Skill order, starting items, item order:** from match timelines, fetched for a sample of matches (`TIMELINE_SAMPLE_RATE`); each section shows its sample size.
- **Match tier:** the rank of the player the match was found through (an approximation of the lobby rank).

---

## Security

- The Riot API key and all secrets stay on the server (`.env`, never committed).
- Passwords: BCrypt. Session tokens: 32 random bytes; only their SHA-256 hash is stored; sessions expire after 30 days.
- All SQL is parameterised; every request parameter is validated (`common/Q`).
- Deploy behind **HTTPS** only, and set security headers (CSP, `X-Frame-Options`) on the frontend host.
- A privacy policy is required before a public release (emails and Riot accounts are personal data, GDPR).

---

## Development workflow

- **Branches:** `main` (released), `dev` (integration), `version-x.y` (release snapshots), `feature/BOXI-<n>-<short-name>` per Jira ticket.
- **Pull requests** into `dev`, with at least one approval; nobody pushes to `dev` or `main` directly.
- **Definition of Done:** acceptance criteria verified by someone else, tests added, `./gradlew test` and `npm run build` green, docs updated.
- **Versions:** `MAJOR.MINOR.PATCH` (this is `0.1.0`); every release gets a tag and a `CHANGELOG.md` entry.

### Tests

```bash
cd lol-stats-backend-java && ./gradlew test      # backend (195 tests)
./gradlew :crawler:test                          # crawler
cd frontend && npm run build                     # frontend build check
```

---

## Roadmap: 0.2 – desktop app

A Windows desktop app built on **ow-electron** (Electron + Overwolf), reusing the React pages of the website:
- **Live game opens automatically** when a game starts: both teams, roles, champions, ranks, win rates, champion stats, streamer mode respected ("Hidden").
- Favorable matchups and most banned champions next to the live game.
- Vertical navigation on the left and a settings page; login optional.
- In-game overlays: lane **gold diff** computed from items, and **manual** enemy summoner spell timers.
- **Carry score** per role (own formula, compared with the role average per tier and patch).

The plan and the Jira backlog for this phase are kept by the team lead.

---

## Notes

- `lol-stats-backend-java/docker-compose.yml` only offers a local Postgres for offline development; Supabase does not need it.
- The footer links to pages (About, Terms, Privacy) that are not built yet.
