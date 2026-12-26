const { app, BrowserWindow, shell, Menu, ipcMain, dialog, safeStorage } = require('electron');
const path = require('path');
const backup = require('./backup');
const updater = require('./updater');
const { net } = require('electron');
const { execFile } = require('child_process');

if (!app.requestSingleInstanceLock()) { app.quit(); }

let win;
let current = { hash: '' };
let updateTimer = null;
let updatePrompted = '';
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
  current = updater.pickPage(app.getPath('userData'), path.join(__dirname, 'app'));
  win.loadFile(current.file);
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
// Windows location (for the PM Diary): Electron's own browser location needs a Google key, so ask Windows directly
ipcMain.handle('loc:get', () => new Promise((res) => {
  if (process.platform !== 'win32') return res({ error: 'unsupported' });
  const ps = "Add-Type -AssemblyName System.Device; $w = New-Object System.Device.Location.GeoCoordinateWatcher([System.Device.Location.GeoPositionAccuracy]::High); $null = $w.TryStart($false, [TimeSpan]::FromSeconds(10)); $t = 0; while (($w.Status -ne 'Ready') -and ($t -lt 100) -and ($w.Permission -ne 'Denied')) { Start-Sleep -Milliseconds 100; $t++ }; $c = $w.Position.Location; if ($w.Permission -eq 'Denied') { 'DENIED' } elseif ($c.IsUnknown) { 'UNKNOWN' } else { '' + $c.Latitude + ',' + $c.Longitude + ',' + $c.HorizontalAccuracy }";
  execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { timeout: 20000, windowsHide: true }, (err, out) => {
    const o = String(out || '').trim();
    if (/DENIED/.test(o)) return res({ error: 'denied' });
    const mm = o.match(/(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?),?([\d.]*)/);
    if (mm) return res({ lat: Number(mm[1]), lng: Number(mm[2]), acc: Number(mm[3]) || null });
    res({ error: err && err.killed ? 'timeout' : 'unavailable' });
  });
}));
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
async function runUpdateCheck() {
  if (!win || win.isDestroyed()) return;
  const res = await updater.checkForUpdate((u, o) => net.fetch(u, o), app.getPath('userData'), path.join(__dirname, 'app'), current.hash, safeStorage);
  lastCheck = { ...res, at: new Date().toISOString() };
  if (!res.updated || res.hash === updatePrompted || !win || win.isDestroyed()) return;
  updatePrompted = res.hash;
  const r = await dialog.showMessageBox(win, {
    type: 'info', buttons: ['Reload now', 'Later'], defaultId: 0, cancelId: 1, title: 'PROMETHEUS update',
    message: 'A new version of PROMETHEUS has been downloaded.',
    detail: 'Reload now to start using it. Your projects are saved and will still be here. Choose Later to keep working; it loads next time you open the app.'
  });
  if (r.response === 0 && !win.isDestroyed()) {
    current = updater.pickPage(app.getPath('userData'), path.join(__dirname, 'app'));
    win.loadFile(current.file);
  }
}
let lastCheck = null;
const fetchFn = (u, o) => net.fetch(u, o);
// Check only (the page shows its own "new version" banner); Update now then loads it
ipcMain.handle('app:checkUpdate', async () => {
  const res = await updater.checkForUpdate(fetchFn, app.getPath('userData'), path.join(__dirname, 'app'), current.hash, safeStorage);
  lastCheck = { ...res, at: new Date().toISOString() };
  const next = updater.pickPage(app.getPath('userData'), path.join(__dirname, 'app'));
  return { ...res, pending: next.hash !== current.hash };
});
// The read-only GitHub key for a private repository
ipcMain.handle('update:keyInfo', () => ({ hasKey: !!updater.readKey(app.getPath('userData'), safeStorage), encrypted: !!(safeStorage && safeStorage.isEncryptionAvailable && safeStorage.isEncryptionAvailable()), lastCheck, repo: updater.REPO }));
ipcMain.handle('update:testKey', (e, token) => updater.testKey(fetchFn, token));
ipcMain.handle('update:saveKey', async (e, token) => {
  const t = String(token || '').trim();
  if (t) { const ok = await updater.testKey(fetchFn, t); if (!ok.ok) return { ok: false, status: ok.status, error: ok.error }; }
  updater.saveKey(app.getPath('userData'), t, safeStorage);
  return { ok: true, cleared: !t };
});
ipcMain.handle('app:updateNow', async () => {
  const res = await updater.checkForUpdate(fetchFn, app.getPath('userData'), path.join(__dirname, 'app'), current.hash, safeStorage);
  if (win && !win.isDestroyed()) { current = updater.pickPage(app.getPath('userData'), path.join(__dirname, 'app')); win.loadFile(current.file); }
  return res;
});
app.whenReady().then(() => {
  createWindow();
  setTimeout(runUpdateCheck, 4000);
  updateTimer = setInterval(runUpdateCheck, 30 * 60 * 1000);
});
app.on('window-all-closed', () => app.quit());
