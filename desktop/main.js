// Prime Chat desktop: the same web app in an Electron window, with a tray icon.
// Closing the window hides it to the tray, so Prime Chat stays connected and keeps
// receiving and decrypting messages in the background.
const { app, BrowserWindow, Tray, Menu, nativeImage, protocol, net, ipcMain, shell, Notification, safeStorage } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }]);
if (!app.requestSingleInstanceLock()) { app.quit(); }
app.setAppUserModelId('io.github.lozspagatee.primechat');

const WEB = path.join(__dirname, 'web');
const img = n => nativeImage.createFromPath(path.join(__dirname, 'build', n));
let win = null, tray = null, quitting = false, toldAboutTray = false, unread = 0;

function showWindow() {
  if (!win) return createWindow();
  if (win.isMinimized()) win.restore();
  win.show(); win.focus();
}

function createWindow() {
  win = new BrowserWindow({
    width: 1100, height: 760, minWidth: 360, minHeight: 480,
    title: 'Prime Chat', icon: path.join(__dirname, 'build', 'icon.png'),
    show: !process.argv.includes('--hidden'), autoHideMenuBar: true, backgroundColor: '#101418',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, backgroundThrottling: false }
  });
  win.loadURL('app://prime/index.html');
  win.on('close', e => {
    if (quitting) return;
    e.preventDefault(); win.hide();
    if (!toldAboutTray && Notification.isSupported()) {
      toldAboutTray = true;
      new Notification({ title: 'Prime Chat is still running', body: 'It keeps receiving messages in the tray. Right-click the tray icon to quit.', icon: path.join(__dirname, 'build', 'icon.png') }).show();
    }
  });
  win.on('focus', () => win.flashFrame(false));
  // Links (for example my.telegram.org) open in the normal browser.
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('app://')) { e.preventDefault(); if (/^https:\/\//.test(url)) shell.openExternal(url); } });
}

function buildTray() {
  tray = new Tray(img('tray.png'));
  tray.setToolTip('Prime Chat');
  const refresh = () => tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open Prime Chat', click: showWindow },
    { type: 'separator' },
    { label: 'Start with Windows', type: 'checkbox', checked: app.getLoginItemSettings().openAtLogin,
      click: item => { app.setLoginItemSettings({ openAtLogin: item.checked, args: ['--hidden'] }); refresh(); } },
    { type: 'separator' },
    { label: 'Quit Prime Chat', click: () => { quitting = true; app.quit(); } }
  ]));
  refresh();
  tray.on('click', showWindow);
  tray.on('double-click', showWindow);
}

// ---- storage: one JSON file in the app's data folder; values encrypted with the OS (DPAPI on Windows) ----
let DB = null, dbFile = null, saveTimer = null;
const canEncrypt = () => { try { return safeStorage.isEncryptionAvailable(); } catch { return false; } };
function db() {
  if (DB) return DB;
  dbFile = path.join(app.getPath('userData'), 'prime-chat-data.json');
  try { DB = JSON.parse(fs.readFileSync(dbFile, 'utf8')); } catch { DB = {}; }
  return DB;
}
function readVal(rec) {
  if (!rec) return null;
  if (rec.e) { try { return safeStorage.decryptString(Buffer.from(rec.v, 'base64')); } catch { return null; } }
  return rec.v;
}
function flush() {
  clearTimeout(saveTimer); saveTimer = null;
  const tmp = dbFile + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(DB)); fs.renameSync(tmp, dbFile);
}
ipcMain.on('store-get', (e, k) => { e.returnValue = readVal(db()[k]); });
ipcMain.on('store-set', (e, k, v) => {
  const d = db();
  if (v == null) delete d[k];
  else d[k] = canEncrypt() ? { e: 1, v: safeStorage.encryptString(String(v)).toString('base64') } : { v: String(v) };
  clearTimeout(saveTimer); saveTimer = setTimeout(flush, 300);
  e.returnValue = true;
});
app.on('will-quit', () => { if (saveTimer) flush(); });

ipcMain.on('show', showWindow);
ipcMain.on('unread', (_e, n) => {
  unread = Math.max(0, Number(n) || 0);
  if (tray) { tray.setImage(img(unread ? 'tray-unread.png' : 'tray.png')); tray.setToolTip(unread ? `Prime Chat: ${unread} new` : 'Prime Chat'); }
  if (win && unread && !win.isFocused()) win.flashFrame(true);
});

app.on('second-instance', showWindow);
app.on('before-quit', () => { quitting = true; });
app.whenReady().then(() => {
  // Serve the web app from inside the package under app://prime/
  protocol.handle('app', req => {
    const rel = decodeURIComponent(new URL(req.url).pathname).replace(/^\/+/, '') || 'index.html';
    const file = path.normalize(path.join(WEB, rel));
    if (!file.startsWith(WEB)) return new Response('Not found', { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });
  buildTray();
  createWindow();
});
app.on('window-all-closed', e => { /* stay in the tray */ });
