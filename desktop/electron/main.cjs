// Electron main process: one window with the React app.
// Dev: loads the Vite dev server. Built: serves dist/ over app://boxi so the History API router works.
const { app, BrowserWindow, protocol, net, shell, ipcMain, screen } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { startWinChance } = require('./winchance/watch.cjs');

const DEV_URL = process.env.BOXI_DEV_URL; // set by `npm run dev`
const DIST = path.join(__dirname, '..', 'dist');

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

function serveDist() {
  protocol.handle('app', (req) => {
    const file = path.normalize(path.join(DIST, decodeURIComponent(new URL(req.url).pathname)));
    // Only files inside dist/; anything without an extension is a page route -> index.html (SPA fallback).
    const inside = file.startsWith(DIST + path.sep);
    const target = inside && path.extname(file) ? file : path.join(DIST, 'index.html');
    return net.fetch(pathToFileURL(target).toString());
  });
}

// The player's Riot account lives in a file on this PC (%APPDATA%/boxi-desktop/riot-account.json),
// so the app knows who plays without logging in.
const riotFile = () => path.join(app.getPath('userData'), 'riot-account.json');
const str = (v) => typeof v === 'string' && v.length > 0 && v.length <= 64;

function readRiotAccount() {
  try { return JSON.parse(fs.readFileSync(riotFile(), 'utf8')); } catch { return null; }
}

ipcMain.on('riot-account:get', (e) => { e.returnValue = readRiotAccount(); });
ipcMain.handle('riot-account:set', (_e, a) => {
  if (a == null) { fs.rmSync(riotFile(), { force: true }); return null; }
  // The page is untrusted input: keep only the known fields, as short strings.
  if (!str(a.name) || !str(a.rawName) || !str(a.tag) || !str(a.region)) throw new Error('Invalid Riot account');
  const clean = { name: a.name, rawName: a.rawName, tag: a.tag, region: a.region };
  fs.writeFileSync(riotFile(), JSON.stringify(clean, null, 2));
  return clean;
});

// Window size and scale (Settings > Window) live in %APPDATA%/boxi-desktop/window.json.
// scale = the page zoom (like Windows display scaling, but only for this app): 1 = 100%.
const MIN_W = 1024, MIN_H = 640;
const SCALES = [0.8, 0.9, 1, 1.1, 1.25, 1.5];
const prefsFile = () => path.join(app.getPath('userData'), 'window.json');
function readPrefs() {
  let p = {};
  try { p = JSON.parse(fs.readFileSync(prefsFile(), 'utf8')) || {}; } catch { /* first start */ }
  return {
    width: Number.isInteger(p.width) ? p.width : 1400,
    height: Number.isInteger(p.height) ? p.height : 880,
    maximized: p.maximized === true,
    scale: SCALES.includes(p.scale) ? p.scale : 1,
  };
}
function writePrefs(patch) {
  const next = { ...readPrefs(), ...patch };
  try { fs.writeFileSync(prefsFile(), JSON.stringify(next, null, 2)); } catch { /* read-only profile: settings just won't persist */ }
  return next;
}
// A size that fits on the screen the window is on (never below the minimum).
function fitSize(win, width, height) {
  const area = (win ? screen.getDisplayMatching(win.getBounds()) : screen.getPrimaryDisplay()).workAreaSize;
  return { width: Math.max(MIN_W, Math.min(width, area.width)), height: Math.max(MIN_H, Math.min(height, area.height)) };
}

// Custom title bar (the page draws it): window buttons and settings come in over IPC from that window only.
const winOf = (e) => BrowserWindow.fromWebContents(e.sender);
ipcMain.on('window:minimize', (e) => winOf(e)?.minimize());
ipcMain.on('window:toggle-maximize', (e) => { const w = winOf(e); if (w) w.isMaximized() ? w.unmaximize() : w.maximize(); });
ipcMain.on('window:close', (e) => winOf(e)?.close());
ipcMain.on('window:state', (e) => {
  const w = winOf(e); const p = readPrefs();
  const [width, height] = w ? w.getSize() : [p.width, p.height];
  e.returnValue = { maximized: !!w?.isMaximized(), width, height, scale: p.scale, scales: SCALES };
});
ipcMain.handle('window:set-size', (e, width, height) => {
  const w = winOf(e);
  if (!w || !Number.isInteger(width) || !Number.isInteger(height)) throw new Error('Invalid size');
  if (w.isMaximized()) w.unmaximize();
  const size = fitSize(w, width, height);
  w.setSize(size.width, size.height);
  w.center();
  writePrefs({ ...size, maximized: false });
  return size;
});
ipcMain.handle('window:set-scale', (e, scale) => {
  if (!SCALES.includes(scale)) throw new Error('Invalid scale');
  winOf(e)?.webContents.setZoomFactor(scale);
  writePrefs({ scale });
  return scale;
});

function createWindow() {
  const prefs = readPrefs();
  const win = new BrowserWindow({
    ...fitSize(null, prefs.width, prefs.height), minWidth: MIN_W, minHeight: MIN_H,
    frame: false,                 // the page draws its own title bar (src/components/TitleBar.jsx)
    backgroundColor: '#07080c', autoHideMenuBar: true, show: false,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, preload: path.join(__dirname, 'preload.cjs') },
  });
  win.once('ready-to-show', () => { if (prefs.maximized) win.maximize(); win.show(); });
  // Scale is re-applied on every load (reloads reset the zoom).
  win.webContents.on('did-finish-load', () => win.webContents.setZoomFactor(readPrefs().scale));
  // The title bar shows maximize or restore; the size is remembered for the next start.
  const sendState = () => win.webContents.send('window:maximized', win.isMaximized());
  win.on('maximize', () => { sendState(); writePrefs({ maximized: true }); });
  win.on('unmaximize', () => { sendState(); writePrefs({ maximized: false }); });
  win.on('resized', () => { if (!win.isMaximized()) { const [width, height] = win.getSize(); writePrefs({ width, height }); } });

  // Links to other sites open in the normal browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    const own = DEV_URL ? url.startsWith(DEV_URL) : url.startsWith('app://boxi/');
    if (!own) { e.preventDefault(); if (/^https?:\/\//.test(url)) shell.openExternal(url); }
  });

  win.loadURL(DEV_URL || 'app://boxi/');
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    const [win] = BrowserWindow.getAllWindows();
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
  });
  app.whenReady().then(() => {
    if (!DEV_URL) serveDist();
    createWindow();
    startWinChance();
    app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
  });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}
