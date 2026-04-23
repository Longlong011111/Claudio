const { Tray, Menu, nativeImage } = require('electron');
const path = require('node:path');

function buildMenu(win, { onQuit }) {
  return Menu.buildFromTemplate([
    {
      label: 'Show / Hide',
      click: () => {
        if (!win) return;
        if (win.isVisible()) win.hide();
        else { win.show(); win.focus(); }
      },
    },
    { type: 'separator' },
    { label: 'Quit Claudio', click: onQuit },
  ]);
}

function createTray(win, { onQuit }) {
  const icon = nativeImage.createFromPath(path.join(__dirname, 'tray-icon.png'));
  const tray = new Tray(icon);
  tray.setToolTip('Claudio ● ON AIR');
  tray.setContextMenu(buildMenu(win, { onQuit }));
  tray.on('click', () => {
    if (!win) return;
    if (win.isVisible()) win.hide();
    else { win.show(); win.focus(); }
  });
  return tray;
}

module.exports = { createTray };
