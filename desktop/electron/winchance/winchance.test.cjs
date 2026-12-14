const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadModel } = require('./model.cjs');
const { readGame } = require('./features.cjs');

const file = (name) => fs.readFileSync(path.join(__dirname, name), 'utf8');
const platt = JSON.parse(file('live_platt.json'));
const predict = loadModel(file('live_lgbm.txt'), platt);

test('the JavaScript trees give the same numbers as LightGBM in Python', () => {
    const { rows, p } = JSON.parse(file('parity.json'));
    assert.ok(rows.length >= 100);
    rows.forEach((row, i) => {
        const inputs = Object.fromEntries(platt.features.map((name, j) => [name, row[j]]));
        assert.ok(Math.abs(predict(inputs) - p[i]) < 1e-9, `row ${i}: ${predict(inputs)} != ${p[i]}`);
    });
});

// 10 players at minute 20. Blue: B0..B4, red: R0..R4. Events as in Riot's liveclientdata_events sample.
function game(changes = {}) {
    const player = (team, i) => ({
        summonerName: `${team === 'ORDER' ? 'B' : 'R'}${i}`, team, level: 10, isDead: false, respawnTimer: 0,
        scores: { creepScore: 100, deaths: 0, kills: 0 }, items: [{ itemID: 1001, count: 1, price: 300 }],
    });
    const players = ['ORDER', 'CHAOS'].flatMap((team) => [0, 1, 2, 3, 4].map((i) => player(team, i)));
    return {
        activePlayer: { summonerName: 'B0' },
        allPlayers: players,
        gameData: { gameTime: 1200, gameMode: 'CLASSIC', mapNumber: 11 },
        events: { Events: [] },
        ...changes,
    };
}
const prices = new Map([[1001, 300], [3089, 3500], [2003, 50]]);
const at = (EventTime, EventName, more = {}) => ({ EventTime, EventName, ...more });

test('a quiet, equal game is all zeros and about even', () => {
    const { inputs, myTeam } = readGame(game(), prices, []);
    const { minute, ...rest } = inputs;
    assert.equal(minute, 20);
    assert.equal(myTeam, 'ORDER');
    assert.deepEqual(Object.entries(rest).filter(([, v]) => v !== 0), []);
    const p = predict(inputs);
    assert.ok(p > 0.4 && p < 0.6, `${p}`);
});

test('players: item gold, levels, CS, kills from deaths, who is dead', () => {
    const data = game();
    data.allPlayers[0].items = [{ itemID: 3089, count: 1 }, { itemID: 2003, count: 3 }]; // +3500 +150 -300
    data.allPlayers[1].items = [{ itemID: 9999, count: 1, price: 800 }]; // unknown item: the game's price
    data.allPlayers[0].level = 12;
    data.allPlayers[0].scores.creepScore = 140;
    Object.assign(data.allPlayers[7], { isDead: true, respawnTimer: 25.5 });
    data.allPlayers[7].scores.deaths = 3;
    data.allPlayers[2].scores.deaths = 1;
    const { inputs } = readGame(data, prices, []);
    assert.equal(inputs.item_gold_diff, 3350 + 500);
    assert.equal(inputs.level_sum_diff, 2);
    assert.equal(inputs.cs_diff, 40);
    assert.equal(inputs.kills_diff, 2);
    assert.equal(inputs.alive_diff, 1);
    assert.equal(inputs.respawn_secs_diff, 25.5);
});

test('events: turrets, inhibitors, recent kills, monsters and buffs', () => {
    const Events = [
        at(500, 'TurretKilled', { TurretKilled: 'Turret_T2_L_03_A' }), // red outer
        at(600, 'TurretKilled', { TurretKilled: 'Turret_T2_L_02_A' }), // red inner
        at(700, 'TurretKilled', { TurretKilled: 'Turret_T1_C_05_A' }), // blue outer
        at(1000, 'InhibKilled', { InhibKilled: 'Barracks_T2_R1' }),    // still down at 1200
        at(800, 'InhibKilled', { InhibKilled: 'Barracks_T1_L1' }),     // respawned
        at(100, 'ChampionKill', { VictimName: 'R1', KillerName: 'B1' }),
        at(1100, 'ChampionKill', { VictimName: 'R2', KillerName: 'B1' }),
        at(1150, 'ChampionKill', { VictimName: 'B3', KillerName: 'Turret_T2_C_05_A' }),
        at(1190, 'ChampionKill', { VictimName: 'R4', KillerName: 'B0' }),
        at(400, 'DragonKill', { DragonType: 'Earth', KillerName: 'B1' }),
        at(700, 'DragonKill', { DragonType: 'Fire', KillerName: 'R1' }),
        at(900, 'DragonKill', { DragonType: 'Air', KillerName: 'Nobody', Assisters: ['B2'] }),
        at(1100, 'DragonKill', { DragonType: 'Elder', KillerName: 'R1' }),
        at(1110, 'BaronKill', { KillerName: 'B1' }),
        at(300, 'HordeKill', { KillerName: 'Minion_T200L1S0N0001' }),
        at(850, 'HeraldKill', { KillerName: 'B1' }),
    ];
    const { inputs } = readGame(game({ events: { Events } }), prices, []);
    assert.equal(inputs.towers_diff, 1);
    assert.equal(inputs.red_deep_towers_lost, 1);
    assert.equal(inputs.blue_deep_towers_lost, 0);
    assert.equal(inputs.red_inhibs_down, 1);
    assert.equal(inputs.blue_inhibs_down, 0);
    assert.equal(inputs.kills_last3_diff, 1); // +1 (R2) -1 (B3) +1 (R4); the old kill does not count
    assert.equal(inputs.dragons_blue, 2);
    assert.equal(inputs.dragons_red, 1);
    assert.equal(inputs.soul_team, 0);
    assert.equal(inputs.elder_secs_left, -(150 - 100));
    assert.equal(inputs.baron_secs_left, 180 - 90);
    assert.equal(inputs.grubs_diff, -1);
    assert.equal(inputs.herald_diff, 1);
});

test('turrets with other names: the first one lost in a lane counts as outer', () => {
    const Events = ['Turret_TChaos_L0_P3', 'Turret_TChaos_L0_P2', 'Turret_TChaos_L1_P3']
        .map((name) => at(600, 'TurretKilled', { TurretKilled: name }));
    const { inputs } = readGame(game({ events: { Events } }), prices, []);
    assert.equal(inputs.towers_diff, 3);
    assert.equal(inputs.red_deep_towers_lost, 1);
});

test('item gold change over 3 minutes uses the history, or nothing when the app started late', () => {
    const data = game();
    data.allPlayers[0].items.push({ itemID: 3089, count: 1 });
    const history = [{ t: 900, diff: 1000 }, { t: 1015, diff: 2000 }, { t: 1150, diff: 3000 }];
    assert.equal(readGame(data, prices, history).inputs.item_gold_delta3, 3500 - 2000);
    assert.equal(readGame(data, prices, []).inputs.item_gold_delta3, 0);
});

test('spectating a replay has no own team', () => {
    assert.equal(readGame(game({ activePlayer: { error: 'spectator' } }), prices, []).myTeam, null);
});

test('no prediction for other modes, the first minute or a finished game', () => {
    const data = (gameData) => game({ gameData: { gameTime: 1200, gameMode: 'CLASSIC', mapNumber: 11, ...gameData } });
    assert.equal(readGame(data({ gameMode: 'ARAM', mapNumber: 12 }), prices, []), null);
    assert.equal(readGame(data({ gameTime: 45 }), prices, []), null);
    assert.equal(readGame(game({ events: { Events: [at(1199, 'GameEnd')] } }), prices, []), null);
    assert.equal(readGame({ errorCode: 'RPC_ERROR' }, prices, []), null);
});
