/**
 * electron-main.js
 * Hlavní proces Electronu – otevře okno s aplikací (index.html).
 * Spuštění: `npm start` (nebo dvojklik na Spustit.bat ve Windows).
 */
const { app, BrowserWindow, Menu } = require('electron');
const path = require('path');

function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 880,
    minWidth: 900,
    minHeight: 600,
    title: 'Hudební studio',
    icon: path.join(__dirname, 'assets', 'icons', 'icon.png'),
    backgroundColor: '#14161b',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      // Hudba se smí přehrát bez nutnosti dalšího kliknutí
      autoplayPolicy: 'no-user-gesture-required'
    }
  });

  // Bez horní nabídky – aplikace má vlastní ovládání
  Menu.setApplicationMenu(null);

  win.loadFile(path.join(__dirname, 'index.html'));

  // F12 otevře vývojářské nástroje (pro případné ladění)
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'F12') {
      win.webContents.toggleDevTools();
    }
  });
}

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
