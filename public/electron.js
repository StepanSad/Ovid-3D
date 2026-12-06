const { app, BrowserWindow, ipcMain, screen, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { isSafeExternalUrl } = require('./safe-url');
const { reportDownloads } = require('./download-report');
const { createUpdateService, initialState: initialUpdateState } = require('./updater');

// Зібрана програма живе у власному профілі «Ovid Reader», окремо від dev-запуску: у package.json немає
// productName, тож інакше обидві брали б %APPDATA%\ovid-reader і один замок single-instance, і встановлена
// версія просто закривалась би, поки відкрито `npm run electron:dev`. Явний --user-data-dir (тестові
// запуски) має перевагу. AppUserModelId збігається з appId інсталятора, щоб ярлик і запущене вікно
// групувались в одну іконку на панелі завдань.
if (app.isPackaged) {
  if (!app.commandLine.hasSwitch('user-data-dir')) {
    app.setPath('userData', path.join(app.getPath('appData'), 'Ovid Reader'));
  }
  if (process.platform === 'win32') app.setAppUserModelId('com.ovid.reader');
}

const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
}

let mainWindow = null;
const isDev = !app.isPackaged;

/**
 * Автоматично знаходить найкращу доступну іконку за списком пріоритетів
 */
function getBestIconPath() {
  const iconPriority = [
    'android-chrome-512x512.png',
    'android-chrome-maskable-512x512.png',
    'android-chrome-192x192.png',
    'apple-touch-icon.png',
    'favicon.ico',
    'favicon-32x32.png',
    'favicon-16x16.png',
    'icon.ico',
    'icon.png',
  ];

  const candidateDirs = [
    __dirname,
    path.join(__dirname, '../public'),
    path.join(__dirname, '../build'),
  ];

  for (const dir of candidateDirs) {
    for (const iconName of iconPriority) {
      const fullPath = path.join(dir, iconName);
      if (fs.existsSync(fullPath)) {
        return fullPath;
      }
    }
  }

  return undefined;
}

function createWindow() {
  const primaryDisplay = screen.getPrimaryDisplay();
  const { width: screenW, height: screenH } = primaryDisplay.workAreaSize;
  const appIcon = getBestIconPath();

  mainWindow = new BrowserWindow({
    width: screenW,
    height: screenH,
    minWidth: 1024,
    minHeight: 700,
    center: true,
    frame: false, // Безрамкове вікно для кастомного TitleBar
    backgroundColor: '#0c0c0e',
    title: 'OVID READER',
    icon: appIcon,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      preload: path.join(__dirname, 'preload.js'),
    },
    show: false,
  });

  // Що сталося з файлом, який користувач зберігає з вікна (копія бібліотеки, посилка): іде запис, готово, скасовано, не вдалося
  reportDownloads(mainWindow.webContents.session);

  // Посилання з вікна («Про програму» тощо) відкриваються в системному браузері, а не в самій програмі,
  // і головне вікно ніколи не переходить на чужу адресу: воно має доступ до electronAPI.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalUrl(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const current = mainWindow.webContents.getURL();
    if (url === current) return; // перезавантаження сторінки
    try {
      // dev: сервер розробки лишається на своєму джерелі (http://localhost:3000)
      if (isDev && new URL(url).origin === new URL(current).origin) return;
    } catch (e) {
      /* некоректна адреса: відхиляється нижче */
    }
    event.preventDefault();
    if (isSafeExternalUrl(url)) shell.openExternal(url);
  });

  // ЗАВЖДИ ВІДКРИВАЄМО ВІКНО РОЗГОРНУТИМ НА ВВЕСЬ ЕКРАН (MAXIMIZED)
  mainWindow.once('ready-to-show', () => {
    mainWindow.maximize();
    mainWindow.show();
  });

  // Передаємо зміни стану вікна на фронтенд для перемикання іконки (□ / ❐)
  mainWindow.on('maximize', () => {
    mainWindow?.webContents.send('window-maximized-change', true);
  });

  mainWindow.on('unmaximize', () => {
    mainWindow?.webContents.send('window-maximized-change', false);
  });

  if (isDev) {
    mainWindow.loadURL('http://localhost:3000');
  } else {
    mainWindow.loadFile(path.join(__dirname, '../build/index.html'));
  }

  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// ----------------------------------------------------
// IPC-обробники дій TitleBar
// ----------------------------------------------------
ipcMain.on('window-minimize', () => {
  mainWindow?.minimize();
});

ipcMain.on('window-maximize-toggle', () => {
  if (!mainWindow) return;
  if (mainWindow.isMaximized()) {
    mainWindow.unmaximize();
  } else {
    mainWindow.maximize();
  }
});

ipcMain.on('window-close', () => {
  mainWindow?.close();
});

ipcMain.handle('window-is-maximized', () => {
  return mainWindow?.isMaximized() ?? true;
});

ipcMain.on('window-fullscreen-toggle', () => {
  if (!mainWindow) return;
  mainWindow.setFullScreen(!mainWindow.isFullScreen());
});

// Версія й середовище для сторінки «Про програму» (app.getVersion() = версія з package.json)
ipcMain.handle('app-get-info', () => ({
  version: app.getVersion(),
  electron: process.versions.electron,
  chrome: process.versions.chrome,
  node: process.versions.node,
  platform: process.platform,
  arch: process.arch,
  packaged: app.isPackaged,
}));

// Відкрити https-посилання у браузері за замовчуванням; адресу перевіряє isSafeExternalUrl
ipcMain.handle('open-external', async (_event, url) => {
  if (!isSafeExternalUrl(url)) return false;
  try {
    await shell.openExternal(url);
    return true;
  } catch (e) {
    return false;
  }
});

// ----------------------------------------------------
// Автооновлення (updater.js): перевіряє саме, а завантажує й ставить лише за командою користувача
// ----------------------------------------------------
let updateService = null;

function setupUpdates() {
  let autoUpdater = null;
  if (app.isPackaged) {
    try {
      ({ autoUpdater } = require('electron-updater'));
    } catch (e) {
      console.warn('[updater] electron-updater не завантажився:', e && e.message);
    }
  }
  updateService = createUpdateService({
    autoUpdater,
    enabled: app.isPackaged, // dev-запуск (npm run electron:dev) не має каналу оновлень
    send: (state) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('update-state', state);
    },
    log: (...args) => console.log('[updater]', ...args),
  });
  updateService.startAutoCheck();
}

// Відповідаємо лише власному вікну програми
const fromMainWindow = (event) => Boolean(mainWindow) && event.sender === mainWindow.webContents;
const noUpdates = () => initialUpdateState(false);

ipcMain.handle('update-get-state', (event) => (updateService && fromMainWindow(event) ? updateService.getState() : noUpdates()));
ipcMain.handle('update-check', (event) => (updateService && fromMainWindow(event) ? updateService.check() : noUpdates()));
ipcMain.handle('update-download', (event) => (updateService && fromMainWindow(event) ? updateService.download() : noUpdates()));
ipcMain.handle('update-install', (event) => Boolean(updateService && fromMainWindow(event) && updateService.install()));

// Скільки місця вільно на диску профілю: там Chromium тримає велику копію бібліотеки, поки вона збирається,
// тож «Зберегти копію» питає про це до початку й у дорозі (null — дізнатися не вдалося)
ipcMain.handle('disk-free-space', async (event) => {
  if (!fromMainWindow(event)) return null;
  try {
    const dir = app.getPath('userData');
    const stats = await fs.promises.statfs(dir);
    const root = path.parse(dir).root;
    return { free: Number(stats.bavail) * Number(stats.bsize), drive: /^[A-Za-z]:/.test(root) ? root.slice(0, 2) : undefined };
  } catch (e) {
    return null;
  }
});

app.whenReady().then(() => {
  createWindow();
  try {
    setupUpdates();
  } catch (e) {
    console.warn('[updater] не вдалося запустити автооновлення:', e && e.message);
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});