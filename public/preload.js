const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  minimize: () => ipcRenderer.send('window-minimize'),
  maximizeToggle: () => ipcRenderer.send('window-maximize-toggle'),
  close: () => ipcRenderer.send('window-close'),
  isMaximized: () => ipcRenderer.invoke('window-is-maximized'),
  toggleFullscreen: () => ipcRenderer.send('window-fullscreen-toggle'),
  onMaximizeChange: (callback) => {
    const handler = (_event, isMax) => callback(isMax);
    ipcRenderer.on('window-maximized-change', handler);
    return () => {
      ipcRenderer.removeListener('window-maximized-change', handler);
    };
  },
  getAppInfo: () => ipcRenderer.invoke('app-get-info'),
  openExternal: (url) => ipcRenderer.invoke('open-external', url),
  getUpdateState: () => ipcRenderer.invoke('update-get-state'),
  checkForUpdates: () => ipcRenderer.invoke('update-check'),
  downloadUpdate: () => ipcRenderer.invoke('update-download'),
  installUpdate: () => ipcRenderer.invoke('update-install'),
  getFreeSpace: () => ipcRenderer.invoke('disk-free-space'),
  onDownloadState: (callback) => {
    const handler = (_event, state) => callback(state);
    ipcRenderer.on('download-state', handler);
    return () => {
      ipcRenderer.removeListener('download-state', handler);
    };
  },
  onUpdateState: (callback) => {
    const handler = (_event, state) => callback(state);
    ipcRenderer.on('update-state', handler);
    return () => {
      ipcRenderer.removeListener('update-state', handler);
    };
  },
});