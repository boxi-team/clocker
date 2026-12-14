# boxi.gg desktop

Electron app with the same pages as the site (`frontend/`), with a vertical navbar on the left.
This is a separate copy of the frontend: a fix made in `frontend/` must also be made here.

Desktop only: Live Game has two layouts, the 3D map (`src/components/RiftScene.jsx`, three.js) with objective
timers, and ten player cards in 2 rows of 5 (`src/components/PlayerCards.jsx`). The choice is kept in localStorage.
Plain Electron for now; it moves to ow-electron (Overwolf) once Overwolf approves the app.

```bash
cd desktop
npm install
npm run dev     # Vite dev server + Electron window with hot reload
npm start       # build to dist/ and open it in Electron (app://boxi)
```

Desktop only: while a game runs on this PC, Live Game shows your team's **win chance**. `electron/winchance/` reads
the game every 5 s from League itself (Live Client Data API, `127.0.0.1:2999`; no Riot key, no backend) and runs a
LightGBM model on it: items, levels, CS, kills, towers, inhibitors, dragons, baron, elder and respawn timers.
Summoner's Rift only, from minute 1. The model (`live_lgbm.txt`, `live_platt.json`) comes from the
`boxi-winchance` project: `python 14_export_app_model.py <clocker>/desktop/electron/winchance`. Tests:
`npm test`. To try it without a game, serve a saved `allgamedata` answer and set `BOXI_LIVE_URL` to it.

The navbar is a floating icon rail on the left; it opens (icons + labels) while the mouse is over it. Settings (gear at the bottom of the navbar)
opens over the app: Riot account, boxi.gg login, theme, optimized mode.

The player's Riot account is saved on disk by the main process, in `%APPDATA%/boxi-desktop/riot-account.json`
(`electron/main.cjs`, exposed to the page as `window.boxi.riotAccount` by `electron/preload.cjs`).
Logging out of boxi.gg keeps it; Settings > Riot account > Remove deletes it.

The backend URL comes from `VITE_API_URL` in `desktop/.env`, the same way as in `frontend/`.
If `npm install` did not download Electron, run `node node_modules/electron/install.js`.
