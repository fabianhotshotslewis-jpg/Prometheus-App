const { app, BrowserWindow, shell, Menu, ipcMain, dialog } = require('electron');
const path = require('path');
const backup = require('./backup');

if (!app.requestSingleInstanceLock()) { app.quit(); }

let win;
function createWindow() {
  win = new BrowserWindow({
    width: 1400, height: 900, minWidth: 1000, minHeight: 650,
    backgroundColor: '#020617', title: 'PROMETHEUS',
    icon: path.join(__dirname, 'app', 'icons', 'icon-256.png'),
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, preload: path.join(__dirname, 'preload.js') }
  });
  Menu.setApplicationMenu(null);
  hookClose();
  win.maximize();
  win.loadFile(path.join(__dirname, 'app', 'index.html'));
  // Windows/Electron quirk: after a native confirm()/alert() (e.g. Import backup) text boxes can stay
  // unclickable until the window loses and regains focus. Nudge focus after every load and after dialogs.
  const nudge = () => { if (!win || win.isDestroyed()) return; win.blur(); win.focus(); win.webContents.focus(); };
  win.webContents.on('did-finish-load', () => { nudge(); setTimeout(nudge, 300); });
  // Web links open in the normal browser; blank pop-ups (print / report windows) stay inside the app
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) { shell.openExternal(url); return { action: 'deny' }; }
    return { action: 'allow' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (/^https?:/i.test(url)) { e.preventDefault(); shell.openExternal(url); }
  });
}
const cfgFile = () => path.join(app.getPath('userData'), 'backup-config.json');
ipcMain.handle('backup:info', () => {
  const c = backup.readConfig(cfgFile());
  return { folder: c.folder || '', lastBackupAt: c.lastBackupAt || '', count: c.folder ? backup.listBackups(c.folder).length : 0, keep: backup.KEEP };
});
ipcMain.handle('backup:choose', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Choose the backup folder (e.g. a folder inside Google Drive)', properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled || !r.filePaths[0]) return { ok: false, canceled: true };
  const c = backup.readConfig(cfgFile()); c.folder = r.filePaths[0]; backup.writeConfig(cfgFile(), c);
  return { ok: true, folder: c.folder };
});
ipcMain.handle('backup:write', (e, json) => {
  try {
    const c = backup.readConfig(cfgFile());
    const res = backup.writeBackup(c.folder, String(json || ''));
    if (res.ok) { c.lastBackupAt = new Date().toISOString(); backup.writeConfig(cfgFile(), c); }
    return res;
  } catch (err) { return { ok: false, error: String(err && err.message || err) }; }
});
// Final backup when the window is closed (if a folder is set and something changed)
let closing = false;
app.on('before-quit', () => { closing = true; });
function hookClose() {
  win.on('close', async (e) => {
    if (win.__backedUp) return;
    const c = backup.readConfig(cfgFile());
    if (!c.folder) return;
    e.preventDefault();
    win.__backedUp = true;
    try {
      await Promise.race([
        win.webContents.executeJavaScript('window.__promBackupOnClose ? window.__promBackupOnClose() : null'),
        new Promise((r) => setTimeout(r, 4000))
      ]);
    } catch (err) { /* never block closing */ }
    win.close();
  });
}
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());
