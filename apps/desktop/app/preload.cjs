// The only bridge between the page and the main process: fixed channels, no raw ipcRenderer exposed.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('wimd', {
  status: () => ipcRenderer.invoke('wimd:status'),
  snapshot: () => ipcRenderer.invoke('wimd:snapshot'),
  syncNow: () => ipcRenderer.invoke('wimd:syncNow'),
  setPaused: (p) => ipcRenderer.invoke('wimd:setPaused', Boolean(p)),
  link: (backendUrl, code, name) => ipcRenderer.invoke('wimd:link', { backendUrl: String(backendUrl), code: String(code), name: String(name) }),
  unlink: () => ipcRenderer.invoke('wimd:unlink'),
  alerts: () => ipcRenderer.invoke('wimd:alerts'),
  setAlerts: (on) => ipcRenderer.invoke('wimd:setAlerts', Boolean(on)),
});
