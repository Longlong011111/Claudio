const { app, BrowserWindow, ipcMain } = require('electron');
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
    minWidth: 320,
    minHeight: 480,
    resizable: true,
    frame: false,
    transparent: true,             // welcome screen needs see-through window
    alwaysOnTop: false,
    backgroundColor: '#00000000',  // fully transparent; renderer paints its own bg
    hasShadow: false,              // 关掉 Windows DWM 给透明窗口加的外圈方框/阴影
    roundedCorners: false,         // Win11: 不画系统 12px 圆角，让 Player 的圆角自己定基调
    thickFrame: false,             // 关掉 WS_THICKFRAME 的 resize 边框（仍可拖 player-top 区域移动窗口）
    backgroundMaterial: 'none',    // Win11 22H2+：显式拒绝 DWM 给透明窗加 mica/acrylic 底
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, 'preload.js'),
    },
  });
  if (DEV) {
    win.loadURL('http://localhost:5174');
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

ipcMain.on('window:minimize', () => { mainWindow?.minimize(); });
ipcMain.on('window:toggle-maximize', () => {
  if (!mainWindow) return;
  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  else mainWindow.maximize();
});
ipcMain.on('window:close', () => { mainWindow?.close(); });
ipcMain.on('window:set-always-on-top', (_e, flag) => {
  mainWindow?.setAlwaysOnTop(!!flag);
});
// 增/缩窗口高度（用于 lyrics 展开时不挤压 Chat）。最大化态下不动。
ipcMain.on('window:resize-by', (_e, deltaHeight) => {
  const d = Number(deltaHeight) || 0;
  console.log('[ipc] window:resize-by delta=%d maximized=%s', d, mainWindow?.isMaximized());
  if (!mainWindow || mainWindow.isMaximized()) return;
  const b = mainWindow.getBounds();
  const newHeight = Math.max(480, b.height + d);
  console.log('[ipc] resize from height=%d to %d', b.height, newHeight);
  mainWindow.setBounds({ x: b.x, y: b.y, width: b.width, height: newHeight });
});
ipcMain.handle('window:is-maximized', () => mainWindow?.isMaximized() ?? false);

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
