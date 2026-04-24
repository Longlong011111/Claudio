const { app, BrowserWindow } = require('electron');
const path = require('node:path');
const { createTray } = require('./tray');
const { registerToggleShortcut, unregisterAll } = require('./shortcut');
const { startAll: startServices, stopAll: stopServices } = require('./services');

// 让 Chromium 不走系统代理访问本机 loopback，避免 VPN/代理导致 fetch 127.0.0.1 返回 502
app.commandLine.appendSwitch('proxy-bypass-list', '<local>;127.0.0.1;localhost;[::1]');

const DEV = !app.isPackaged;

let mainWindow = null;
let tray = null;

function createWindow() {
  const win = new BrowserWindow({
    width: 420,
    height: 740,
    resizable: false,
    frame: false,
    alwaysOnTop: true,
    backgroundColor: '#0a0a0a',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, 'preload.js'),
    },
  });
  if (DEV) {
    win.loadURL('http://localhost:5173');
    win.webContents.openDevTools({ mode: 'detach' });
  } else {
    win.loadFile(path.join(__dirname, '../dist-renderer/index.html'));
  }
  // 点 X 时隐藏到托盘而非退出
  win.on('close', (e) => {
    if (!app.isQuitting) {
      e.preventDefault();
      win.hide();
    }
  });
  return win;
}

app.whenReady().then(() => {
  startServices();
  mainWindow = createWindow();
  tray = createTray(mainWindow, {
    onQuit: () => { app.isQuitting = true; app.quit(); },
  });
  registerToggleShortcut(mainWindow, 'Control+Alt+C');
});

app.on('before-quit', () => {
  stopServices();
});
app.on('will-quit', () => {
  unregisterAll();
  stopServices();
});
// Windows/Linux: 即便所有窗口关闭也不退（托盘驻留）
app.on('window-all-closed', (e) => {
  e?.preventDefault?.();
});
