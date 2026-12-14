// Win chance of the game running on this PC. While a game runs, League answers on https://127.0.0.1:2999
// (Live Client Data API). Every 5 s we read it, run the model and send the result to the page. No Riot key, no
// backend; only the item prices come from the internet (Data Dragon).
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const path = require('node:path');
const { BrowserWindow, ipcMain } = require('electron');
const { loadModel } = require('./model.cjs');
const { readGame } = require('./features.cjs');

// BOXI_LIVE_URL points at a fake game while developing.
const LIVE_URL = process.env.BOXI_LIVE_URL || 'https://127.0.0.1:2999/liveclientdata/allgamedata';
const EVERY_MS = 5000;
const DDRAGON = 'https://ddragon.leagueoflegends.com';

// The answer, or null when no game is running (nothing listens on the port) or it is still loading.
function ask(url) {
    return new Promise((resolve) => {
        const u = new URL(url);
        const req = (u.protocol === 'https:' ? https : http).get(u, {
            timeout: 3000,
            // the game's own self-signed certificate, and only on 127.0.0.1
            rejectUnauthorized: u.hostname !== '127.0.0.1',
        }, (res) => {
            let body = '';
            res.setEncoding('utf8');
            res.on('data', (c) => { body += c; });
            res.on('end', () => {
                try { resolve(res.statusCode === 200 ? JSON.parse(body) : null); } catch { resolve(null); }
            });
        });
        req.on('timeout', () => req.destroy());
        req.on('error', () => resolve(null));
    });
}

// Item id -> full gold value of the current patch. Empty on failure: the game's own "price" field is used then.
async function loadPrices() {
    try {
        const get = async (url) => (await fetch(url, { signal: AbortSignal.timeout(8000) })).json();
        const [version] = await get(`${DDRAGON}/api/versions.json`);
        const { data } = await get(`${DDRAGON}/cdn/${version}/data/en_US/item.json`);
        return new Map(Object.entries(data).map(([id, item]) => [Number(id), item.gold.total]));
    } catch {
        return new Map();
    }
}

// What the page shows, from the player's side (blue's side when watching a replay).
function view(game, blueChance) {
    const side = game.myTeam === 'CHAOS' ? -1 : 1;
    const i = game.inputs;
    return {
        minute: i.minute,
        spectating: !game.myTeam,
        team: game.myTeam ?? 'ORDER',
        chance: side === 1 ? blueChance : 1 - blueChance,
        itemGold: side * i.item_gold_diff,
        kills: side * i.kills_diff,
        towers: side * i.towers_diff,
        dragons: side === 1 ? [i.dragons_blue, i.dragons_red] : [i.dragons_red, i.dragons_blue],
    };
}

function startWinChance() {
    const platt = JSON.parse(fs.readFileSync(path.join(__dirname, 'live_platt.json'), 'utf8'));
    const predict = loadModel(fs.readFileSync(path.join(__dirname, 'live_lgbm.txt'), 'utf8'), platt);
    let current = null;
    let prices = null;
    let history = []; // item gold lead of this game over time

    ipcMain.on('winchance:get', (e) => { e.returnValue = current; });

    const tick = async () => {
        let next = null;
        try {
            const data = await ask(LIVE_URL);
            if (data) {
                if (!prices?.size) prices = await loadPrices();
                const time = data.gameData?.gameTime;
                if (history.length && time < history.at(-1).t) history = []; // a new game
                const game = readGame(data, prices, history);
                if (game) {
                    history.push({ t: game.now, diff: game.diff });
                    next = view(game, predict(game.inputs));
                }
            } else {
                prices = null; // fetched again for the next game, so a new patch is picked up
            }
        } catch (e) {
            console.error('win chance:', e.message);
        }
        if (next || current) {
            current = next;
            for (const w of BrowserWindow.getAllWindows()) w.webContents.send('winchance:update', current);
        }
        setTimeout(tick, EVERY_MS);
    };
    tick();
}

module.exports = { startWinChance };
