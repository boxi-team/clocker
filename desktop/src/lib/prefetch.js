import { prime } from './memo';
import { Q } from './queries';
import { DEFAULTS, LEADERBOARD_DEFAULTS } from './constants';

// Loads the other pages' data in the background, so opening them is instant (see memo.js).
// Runs one request at a time when the app is idle, skips what is already cached, ignores failures.
// Champions page defaults (Tier cards and Table share the same request).
const TIER_DEFAULT = { tier: DEFAULTS.tier, queue: DEFAULTS.queue, patch: DEFAULTS.patch, role: undefined, sort: 'score', minGames: 10, limit: 500 };

const idle = () => new Promise((r) => (window.requestIdleCallback ? requestIdleCallback(() => r(), { timeout: 2000 }) : setTimeout(r, 300)));

let running = null;
export function prefetchPages(summoner) {
    const who = summoner ? `${summoner.region}:${summoner.name}` : '';
    if (running === who) return;
    running = who;
    const jobs = [
        Q.meta(), Q.banned(), Q.topPlayers(summoner?.region || 'EUW'),
        Q.tierList(TIER_DEFAULT), Q.patches(), Q.champions(),
        Q.leaderboard(LEADERBOARD_DEFAULTS.region, LEADERBOARD_DEFAULTS.tier, LEADERBOARD_DEFAULTS.limit),
    ];
    (async () => {
        if (summoner) {
            // your profile and recent games: Home's title and the Profile page use them
            await idle();
            const p = await prime(...Q.summoner(summoner.name, summoner.region)).catch(() => null);
            if (p?.puuid) jobs.unshift(Q.matches(p.puuid));
        }
        for (const [key, fn] of jobs) {
            if (running !== who) return;   // the player changed: a newer run takes over
            await idle();
            await prime(key, fn).catch(() => {});
        }
    })();
}
