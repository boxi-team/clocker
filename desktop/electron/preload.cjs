// Bridge between the page and the main process. The page gets only these functions, no Node access.
const { contextBridge, ipcRenderer } = require('electron');

// Read once at startup (tiny file), then kept in sync by save().
let riotAccount = ipcRenderer.sendSync('riot-account:get');

contextBridge.exposeInMainWorld('boxi', {
  // Custom title bar and Settings > Window.
  window: {
    minimize: () => ipcRenderer.send('window:minimize'),
    toggleMaximize: () => ipcRenderer.send('window:toggle-maximize'),
    close: () => ipcRenderer.send('window:close'),
    state: () => ipcRenderer.sendSync('window:state'),   // { maximized, width, height, scale, scales }
    setSize: (width, height) => ipcRenderer.invoke('window:set-size', width, height),
    setScale: (scale) => ipcRenderer.invoke('window:set-scale', scale),
    // Calls cb(true|false) when the window is maximized or restored; returns the unsubscribe function.
    onMaximized: (cb) => {
      const fn = (_e, v) => cb(v);
      ipcRenderer.on('window:maximized', fn);
      return () => ipcRenderer.removeListener('window:maximized', fn);
    },
  },
  // Win chance of the game running on this PC (electron/winchance), null outside a game.
  winChance: {
    get: () => ipcRenderer.sendSync('winchance:get'),
    onUpdate: (cb) => {
      const fn = (_e, game) => cb(game);
      ipcRenderer.on('winchance:update', fn);
      return () => ipcRenderer.removeListener('winchance:update', fn);
    },
  },
  riotAccount: {
    get: () => riotAccount,
    // Keeps what the main process actually wrote (cleaned); a rejected save leaves the old value.
    save: async (account) => (riotAccount = await ipcRenderer.invoke('riot-account:set', account)),
  },
});
