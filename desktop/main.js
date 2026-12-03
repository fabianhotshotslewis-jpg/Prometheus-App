const { app, BrowserWindow, shell, Menu } = require('electron');
const path = require('path');

if (!app.requestSingleInstanceLock()) { app.quit(); }

let win;
function createWindow() {
  win = new BrowserWindow({
    width: 1400, height: 900, minWidth: 1000, minHeight: 650,
    backgroundColor: '#020617', title: 'PROMETHEUS',
    icon: path.join(__dirname, 'app', 'icons', 'icon-256.png'),
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  Menu.setApplicationMenu(null);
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
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());
