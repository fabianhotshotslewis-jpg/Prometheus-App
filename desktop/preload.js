const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('promDesktop', {
  getBackupInfo: () => ipcRenderer.invoke('backup:info'),
  chooseBackupFolder: () => ipcRenderer.invoke('backup:choose'),
  writeBackup: (json) => ipcRenderer.invoke('backup:write', json),
  updateNow: () => ipcRenderer.invoke('app:updateNow'),
  getLocation: () => ipcRenderer.invoke('loc:get')
});
