const { app, BrowserWindow, shell } = require('electron');
const path = require('path');

app.whenReady().then(() => {
  const win = new BrowserWindow({
    width: 900, height: 860, minWidth: 600, minHeight: 640,
    backgroundColor: '#14181f', autoHideMenuBar: true, title: 'Rustbolt: City Rescue'
  });
  win.removeMenu();
  // Links open in the normal browser, never inside the game.
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (event, url) => { event.preventDefault(); if (url.startsWith('https:')) shell.openExternal(url); });
  win.loadFile(path.join(__dirname, 'game', 'index.html'));
});
app.on('window-all-closed', () => app.quit());
