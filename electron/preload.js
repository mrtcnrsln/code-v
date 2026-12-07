const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('codevElectron', {
  getServerPort:    () => ipcRenderer.invoke('get-server-port'),
  getPlatform:      () => ipcRenderer.invoke('get-platform'),
  openFolderDialog: () => ipcRenderer.invoke('open-folder-dialog'),
  workspaceChanged: p => ipcRenderer.invoke('workspace-changed', String(p || '')),
  // Open someone else's session (address or invite link) in this window.
  joinRemote:       url => ipcRenderer.invoke('join-remote', String(url || '')),
  // Back to your own CodeV (welcome screen).
  goHome:           where => ipcRenderer.invoke('go-home', where === 'join' ? 'join' : ''),
  isElectron: true
});
