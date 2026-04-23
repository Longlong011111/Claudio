const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('claudio', {
  serverUrl: 'http://127.0.0.1:8080',
  wsUrl:     'ws://127.0.0.1:8080/stream',
});
