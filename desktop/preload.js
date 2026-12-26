const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('promDesktop', {
  getBackupInfo: () => ipcRenderer.invoke('backup:info'),
  chooseBackupFolder: () => ipcRenderer.invoke('backup:choose'),
  writeBackup: (json) => ipcRenderer.invoke('backup:write', json),
  updateNow: () => ipcRenderer.invoke('app:updateNow'),
  checkUpdate: () => ipcRenderer.invoke('app:checkUpdate'),
  updateKeyInfo: () => ipcRenderer.invoke('update:keyInfo'),
  testUpdateKey: (t) => ipcRenderer.invoke('update:testKey', t),
  saveUpdateKey: (t) => ipcRenderer.invoke('update:saveKey', t),
  getLocation: () => ipcRenderer.invoke('loc:get')
});
