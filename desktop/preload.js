// Small bridge the web app uses when it runs inside the desktop app.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('primeDesktop', {
  show: () => ipcRenderer.send('show'),
  unread: n => ipcRenderer.send('unread', n),
  // Saved in a file by the desktop app, encrypted with your Windows account (DPAPI).
  store: {
    getItem: k => ipcRenderer.sendSync('store-get', String(k)),
    setItem: (k, v) => { ipcRenderer.sendSync('store-set', String(k), String(v)); },
    removeItem: k => { ipcRenderer.sendSync('store-set', String(k), null); }
  }
});
