const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('spotter', {
  cmd: (name, args) => ipcRenderer.invoke('cmd', name, args),
  onState: fn => ipcRenderer.on('state', (_e, s) => fn(s)),
  onAction: fn => ipcRenderer.on('action', (_e, a) => fn(a)),
});
