const { app, BrowserWindow, shell, protocol, net, session } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');

const LIVE_URL = process.env.MAZE_APP_URL || '';
const DIST_ROOT = path.resolve(__dirname, '..', 'dist');
const PRODUCTION_WORKER_ORIGIN = 'https://nyumba-yangu-backend.peruvianyazz.workers.dev';

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'maze',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

function registerDistProtocol() {
  protocol.handle('maze', (request) => {
    const reqUrl = new URL(request.url);
    let pathname = decodeURIComponent(reqUrl.pathname || '/');
    if (pathname === '/' || pathname === '') {
      pathname = '/index.html';
    }

    const candidate = path.resolve(DIST_ROOT, pathname.replace(/^\/+/, ''));
    const insideDist =
      candidate === DIST_ROOT || candidate.startsWith(DIST_ROOT + path.sep);

    let targetFile = path.join(DIST_ROOT, 'index.html');
    if (insideDist && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      targetFile = candidate;
    }

    return net.fetch(pathToFileURL(targetFile).toString());
  });
}

function readPackagedMeta() {
  try {
    const flavorFile = path.join(DIST_ROOT, 'maze-flavor.json');
    if (fs.existsSync(flavorFile)) {
      return JSON.parse(fs.readFileSync(flavorFile, 'utf8')) || {};
    }
  } catch {
    // Ignore parse error and fall back to defaults
  }
  return {};
}

function detectPackagedFlavor() {
  const parsed = readPackagedMeta();
  if (parsed && parsed.flavor === 'business') return 'business';
  if (parsed && parsed.flavor === 'consumer') return 'consumer';
  return String(app.getName() || '').toLowerCase().includes('business')
    ? 'business'
    : 'consumer';
}

function detectPackagedAppEnv() {
  const fromEnv = String(process.env.MAZE_APP_ENV || process.env.VITE_APP_ENV || '')
    .trim()
    .toLowerCase();
  if (fromEnv) return fromEnv;
  const parsed = readPackagedMeta();
  if (parsed && typeof parsed.appEnv === 'string' && parsed.appEnv.trim()) {
    return parsed.appEnv.trim().toLowerCase();
  }
  return 'unset';
}

function assertDesktopLiveUrlAllowed(liveUrl, appEnv) {
  if (!liveUrl) return;
  try {
    const origin = new URL(liveUrl).origin;
    if (appEnv !== 'production' && origin === PRODUCTION_WORKER_ORIGIN) {
      throw new Error(
        `Non-production desktop environment ("${appEnv}") cannot load production URL (${PRODUCTION_WORKER_ORIGIN}).`
      );
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('cannot load production URL')) {
      throw err;
    }
    throw new Error(`Invalid MAZE_APP_URL: ${liveUrl}`);
  }
}

function createWindow() {
  const isBusiness = detectPackagedFlavor() === 'business';
  const appEnv = detectPackagedAppEnv();
  assertDesktopLiveUrlAllowed(LIVE_URL, appEnv);
  const envSuffix =
    appEnv === 'staging'
      ? ' [Staging]'
      : appEnv === 'preview'
        ? ' [Preview]'
        : appEnv === 'local'
          ? ' [Local]'
          : '';
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 390,
    minHeight: 640,
    title: `${isBusiness ? 'Maze® Business — Vendor & POS' : 'Maze® — Nyumba Yangu'}${envSuffix}`,
    backgroundColor: isBusiness ? '#ECFDF5' : '#F5F7FA',
    icon: path.join(
      __dirname,
      '..',
      'public',
      isBusiness ? 'business-icon.png' : 'icon.png'
    ),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.setMenuBarVisibility(false);

  if (LIVE_URL) {
    win.loadURL(LIVE_URL);
  } else {
    win.loadURL('maze://app/');
  }

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });
  win.webContents.on('select-bluetooth-device', (event, deviceList, callback) => {
    event.preventDefault();
    if (Array.isArray(deviceList) && deviceList.length > 0) {
      callback(deviceList[0].deviceId);
    } else {
      callback('');
    }
  });

  win.webContents.session.on('select-serial-port', (event, portList, webContents, callback) => {
    event.preventDefault();
    if (Array.isArray(portList) && portList.length > 0 && isTrustedAppOrigin(webContents?.getURL?.() || '')) {
      callback(portList[0].portId);
    } else {
      callback('');
    }
  });

  win.webContents.session.on('select-hid-device', (event, details, callback) => {
    event.preventDefault();
    const first = details?.deviceList?.[0];
    if (first && isTrustedAppOrigin(details?.frame?.url || win.webContents.getURL() || '')) {
      callback(first.deviceId);
    } else {
      callback('');
    }
  });
}

function isTrustedAppOrigin(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  if (rawUrl.startsWith('maze://app')) return true;
  if (LIVE_URL) {
    try {
      return new URL(rawUrl).origin === new URL(LIVE_URL).origin;
    } catch {
      return false;
    }
  }
  return false;
}

app.whenReady().then(() => {
  if (!LIVE_URL) {
    registerDistProtocol();
  }

  const ALLOWED_PERMISSIONS = new Set([
    'geolocation',
    'media',
    'notifications',
    'bluetooth',
    'usb',
    'serial',
    'hid',
    'clipboard-sanitized-write',
  ]);
  const ALLOWED_DEVICE_TYPES = new Set(['usb', 'serial', 'hid', 'bluetooth']);

  session.defaultSession.setPermissionCheckHandler((webContents, permission, requestingOrigin) => {
    const candidateOrigin = requestingOrigin || webContents?.getURL?.() || '';
    return ALLOWED_PERMISSIONS.has(permission) && isTrustedAppOrigin(candidateOrigin);
  });
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const candidateOrigin = details?.requestingUrl || webContents?.getURL?.() || '';
    callback(ALLOWED_PERMISSIONS.has(permission) && isTrustedAppOrigin(candidateOrigin));
  });
  session.defaultSession.setDevicePermissionHandler((details) => {
    const candidateOrigin = details?.origin || '';
    return ALLOWED_DEVICE_TYPES.has(details?.deviceType) && isTrustedAppOrigin(candidateOrigin);
  });

  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
