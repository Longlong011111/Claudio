const { globalShortcut } = require('electron');

function registerToggleShortcut(win, accel = 'Control+Alt+C') {
  const ok = globalShortcut.register(accel, () => {
    if (!win) return;
    if (win.isVisible() && win.isFocused()) win.hide();
    else { win.show(); win.focus(); }
  });
  if (!ok) console.error(`[shortcut] failed to register ${accel}`);
  return ok;
}

function unregisterAll() {
  globalShortcut.unregisterAll();
}

module.exports = { registerToggleShortcut, unregisterAll };
