// Turns one /liveclientdata/allgamedata answer (the game running on this PC) into the model's inputs.
// The definitions must stay the same as in training (boxi-winchance/11_build_live_rows.py): blue (ORDER) minus
// red (CHAOS), and only what a player can see in game.

const BLUE = 'ORDER';
const RED = 'CHAOS';
const INHIB_RESPAWN = 300; // seconds
const BARON_BUFF = 180;
const ELDER_BUFF = 150;

const sign = (team) => (team === BLUE ? 1 : -1);
const other = (team) => (team === BLUE ? RED : BLUE);

// Events name players by Riot ID, with or without the tag, depending on the client version.
function teamLookup(players) {
    const map = new Map();
    for (const p of players) {
        for (const name of [p.riotId, p.riotIdGameName, p.summonerName]) {
            if (!name) continue;
            map.set(name, p.team);
            map.set(name.split('#')[0], p.team);
        }
    }
    return map;
}

// Turrets, inhibitors and minions carry their team in the name: Turret_T1_..., Barracks_T2_R1, Minion_T200...
function unitTeam(name = '') {
    if (/_(T1|TOrder)/.test(name)) return BLUE;
    if (/_(T2|TChaos)/.test(name)) return RED;
    return null;
}

// Which team took a monster: the killer (a player or one of their units), else whoever assisted.
function takenBy(event, lookup) {
    for (const name of [event.KillerName, ...(event.Assisters ?? [])]) {
        const team = lookup.get(name) ?? unitTeam(name);
        if (team) return team;
    }
    return null;
}

// Inner, inhibitor and nexus turrets each team has lost. Old names say which turret it is (outer = L_03, R_03,
// C_05); for any other name, the first turret lost in a lane is taken as the outer one.
function turretsLost(events) {
    const lost = { [BLUE]: 0, [RED]: 0 };
    const deep = { [BLUE]: 0, [RED]: 0 };
    const openLanes = new Set();
    for (const e of events) {
        if (e.EventName !== 'TurretKilled') continue;
        const name = e.TurretKilled ?? '';
        const owner = unitTeam(name);
        if (!owner) continue;
        const old = /_T[12]_([LCR])_(\d\d)/.exec(name);
        const lane = `${owner}:${old?.[1] ?? /_(L\d|[LCR])_/.exec(name)?.[1] ?? name}`;
        const outer = old ? old[2] === (old[1] === 'C' ? '05' : '03') : !openLanes.has(lane);
        openLanes.add(lane);
        lost[owner] += 1;
        if (!outer) deep[owner] += 1;
    }
    return { lost, deep };
}

/**
 * data: the allgamedata answer. prices: Map(itemID -> full item gold). history: earlier [{ t, diff }] item gold
 * differences of this game, oldest first. Returns null when there is nothing to predict, else
 * { now, diff, myTeam, inputs }.
 */
function readGame(data, prices, history) {
    const players = data?.allPlayers;
    const game = data?.gameData;
    const events = data?.events?.Events;
    if (!Array.isArray(players) || !players.length || !Array.isArray(events)) return null;
    // Only normal Summoner's Rift games: the model never saw anything else. Training rows start at minute 1.
    if (game?.mapNumber !== 11 || game.gameMode !== 'CLASSIC' || !(game.gameTime >= 60)) return null;
    if (events.some((e) => e.EventName === 'GameEnd')) return null;
    const now = game.gameTime;
    const lookup = teamLookup(players);

    const total = () => ({ [BLUE]: 0, [RED]: 0 });
    const gold = total(), level = total(), cs = total(), deaths = total(), dead = total(), respawn = total();
    for (const p of players) {
        if (p.team !== BLUE && p.team !== RED) return null;
        for (const item of p.items ?? []) {
            gold[p.team] += (prices.get(item.itemID) ?? item.price ?? 0) * (item.count ?? 1);
        }
        level[p.team] += p.level ?? 1;
        cs[p.team] += p.scores?.creepScore ?? 0;
        deaths[p.team] += p.scores?.deaths ?? 0;
        if (p.isDead) {
            dead[p.team] += 1;
            respawn[p.team] += Math.max(0, p.respawnTimer ?? 0);
        }
    }

    let killsLast3 = 0, grubs = 0, herald = 0, atakhan = 0, baron = null, elder = null;
    const dragons = total(), inhibs = total();
    for (const e of events) {
        const age = now - e.EventTime;
        if (e.EventName === 'ChampionKill') {
            const victim = lookup.get(e.VictimName);
            if (victim && age < 180) killsLast3 += sign(other(victim));
        } else if (e.EventName === 'InhibKilled') {
            const owner = unitTeam(e.InhibKilled);
            if (owner && age < INHIB_RESPAWN) inhibs[owner] += 1;
        } else if (/^(Dragon|Baron|Herald|Horde|Atakhan)Kill$/.test(e.EventName)) {
            const team = takenBy(e, lookup);
            if (!team) continue;
            if (e.EventName === 'DragonKill') {
                if (e.DragonType === 'Elder') elder = { team, at: e.EventTime };
                else dragons[team] += 1;
            } else if (e.EventName === 'BaronKill') baron = { team, at: e.EventTime };
            else if (e.EventName === 'HeraldKill') herald += sign(team);
            else if (e.EventName === 'HordeKill') grubs += sign(team);
            else atakhan += sign(team);
        }
    }
    const buffLeft = (buff, length) => (buff ? sign(buff.team) * Math.max(0, length - (now - buff.at)) : 0);
    const turrets = turretsLost(events);

    const diff = gold[BLUE] - gold[RED];
    // Item gold lead 3 minutes ago (nobody had items at 0:00). If the app started mid-game: the oldest we have.
    let before = 0;
    if (now > 180) before = (history.filter((h) => h.t <= now - 180).at(-1) ?? history[0])?.diff ?? diff;

    const me = data.activePlayer;
    return {
        now,
        diff,
        myTeam: lookup.get(me?.riotId) ?? lookup.get(me?.summonerName) ?? null, // null when spectating a replay
        inputs: {
            minute: Math.floor(now / 60),
            item_gold_diff: diff,
            level_sum_diff: level[BLUE] - level[RED],
            cs_diff: cs[BLUE] - cs[RED],
            kills_diff: deaths[RED] - deaths[BLUE], // every death counts for the other team, executes too
            kills_last3_diff: killsLast3,
            item_gold_delta3: diff - before,
            towers_diff: turrets.lost[RED] - turrets.lost[BLUE],
            blue_deep_towers_lost: turrets.deep[BLUE],
            red_deep_towers_lost: turrets.deep[RED],
            blue_inhibs_down: inhibs[BLUE],
            red_inhibs_down: inhibs[RED],
            dragons_blue: dragons[BLUE],
            dragons_red: dragons[RED],
            soul_team: dragons[BLUE] >= 4 ? 1 : dragons[RED] >= 4 ? -1 : 0,
            elder_secs_left: buffLeft(elder, ELDER_BUFF),
            baron_secs_left: buffLeft(baron, BARON_BUFF),
            grubs_diff: grubs,
            herald_diff: herald,
            atakhan_diff: atakhan,
            alive_diff: dead[RED] - dead[BLUE],
            respawn_secs_diff: respawn[RED] - respawn[BLUE],
        },
    };
}

module.exports = { readGame };
