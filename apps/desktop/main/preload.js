const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('claudio', {
  serverUrl: 'http://127.0.0.1:8080',
  wsUrl:     'ws://127.0.0.1:8080/stream',
  window: {
    minimize:       () => ipcRenderer.send('window:minimize'),
    toggleMaximize: () => ipcRenderer.send('window:toggle-maximize'),
    close:          () => ipcRenderer.send('window:close'),
    setAlwaysOnTop: (flag) => ipcRenderer.send('window:set-always-on-top', !!flag),
    resizeBy: (deltaHeight) => ipcRenderer.send('window:resize-by', Number(deltaHeight) || 0),
  },
});
