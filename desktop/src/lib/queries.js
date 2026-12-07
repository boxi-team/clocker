import { getChampions, getLeaderboard, getMatchHistory, getMetaSnapshot, getMostBanned, getPatches, getSummoner, getTierList, getTopPlayers } from '../services/riotService';

// Requests shared by the pages and the prefetch: [memo key, fetch function]. The key holds every parameter,
// so a page and the prefetch asking for the same thing hit the same cached entry.
export const Q = {
    meta: () => ['home:meta', () => getMetaSnapshot()],
    banned: () => ['home:banned', () => getMostBanned(8).catch(() => [])],
    topPlayers: (region) => [`home:top:${region}`, () => getTopPlayers(region, 10)],
    champions: () => ['champions', () => getChampions()],
    patches: () => ['patches', () => getPatches().catch(() => ({ data: [] }))],
    tierList: (f) => [`tier:${JSON.stringify(f)}`, () => getTierList(f)],
    leaderboard: (region, tier, limit) => [`lb:${region}:${tier}:${limit}`, () => getLeaderboard(region, tier, limit)],
    summoner: (name, region) => [`summoner:${region}:${name}`.toLowerCase(), () => getSummoner(name, region)],
    matches: (puuid, queue = 'all', count = 20) => [`matches:${puuid}:${queue}:${count}`, () => getMatchHistory(puuid, queue, count)],
};
