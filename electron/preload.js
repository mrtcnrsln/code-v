const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('codevElectron', {
  getServerPort:    () => ipcRenderer.invoke('get-server-port'),
  getPlatform:      () => ipcRenderer.invoke('get-platform'),
  openFolderDialog: () => ipcRenderer.invoke('open-folder-dialog'),
  workspaceChanged: p => ipcRenderer.invoke('workspace-changed', String(p || '')),
  isElectron: true
});
