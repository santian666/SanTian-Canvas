'use strict';

const {
  app, BrowserWindow, ipcMain, clipboard, shell, session,
  webContents, protocol, net, dialog, nativeImage, safeStorage
} = require('electron');
const fs = require('fs');
const path = require('path');

const { initConfig } = require('./main/config.cjs');
const security = require('./main/security.cjs');
const { createCookieVault } = require('./main/cookieVault.cjs');
const { createProjectsStore, registerProjectsStoreIpc } = require('./main/projectsStore.cjs');
const { extOfMime, createMediaManager } = require('./main/media.cjs');
const { registerNetAndFilesIpc } = require('./main/netAndFiles.cjs');
const { createCaptureService } = require('./main/capture.cjs');
const { createGuestCdpService } = require('./main/guestCdp.cjs');
const { createWindowManager } = require('./main/window.cjs');
const { createUpdateService } = require('./main/updater.cjs');

const config = initConfig(app, nativeImage, __dirname);

process.on('uncaughtException', (e) => config.boot('UNCAUGHT ' + ((e && (e.stack || e.message)) || e)));
process.on('unhandledRejection', (e) => config.boot('REJECT ' + String((e && (e.stack || e.message)) || e)));

protocol.registerSchemesAsPrivileged([{
  scheme: 'acmedia',
  privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true }
}]);

const windowMgr = createWindowManager({ app, BrowserWindow, config });
const guards = security.createIpcGuards(ipcMain, windowMgr.mainWindows, __dirname, config.boot);
const projectsStore = createProjectsStore(app.getPath('userData'));
const cookieVault = createCookieVault(app.getPath('userData'), safeStorage, config.boot);
const mediaMgr = createMediaManager({ app, net, shell, config });

let guestService = null;
const captureService = createCaptureService({
  guards,
  getGuestService: () => guestService
});

registerProjectsStoreIpc(guards, projectsStore);
mediaMgr.registerMediaIpc(guards);
const { nodeMediaBytes } = registerNetAndFilesIpc({
  app, BrowserWindow, clipboard, shell, net, dialog, nativeImage, safeStorage,
  config, mediaMgr, extOfMime, projectsStore,
  getMainWindows: windowMgr.mainWindows,
  guards
});

guestService = createGuestCdpService({
  app, BrowserWindow, session, webContents, clipboard, nativeImage,
  config, security, cookieVault, mediaMgr, nodeMediaBytes,
  capHolding: captureService.capHolding,
  guards
});

const updateService = createUpdateService({
  app, net, config,
  getMainWindows: windowMgr.mainWindows,
  guards
});

const guestPreloadPath = path.join(__dirname, 'main', 'guestPreload.cjs');
const guestSessions = new Set();

app.on('web-contents-created', (event, wc) => {
  try {
    if (wc.session && wc.session !== session.defaultSession) {
      guestSessions.add(wc.session);
      const part = String(wc.session.partition || '');
      const mPart = /^persist:doubao-(.+)$/i.exec(part);
      const accountId = mPart ? mPart[1] : '';
      security.hardenGuestSession(wc.session, config.boot, {
        guestPreloadPath,
        onCookiesChanged: (ses) => {
          if (accountId) cookieVault.flushAndSnapshot(ses, accountId, '').catch(() => {});
        }
      });
      if (typeof wc.getUserAgent === 'function' && typeof wc.setUserAgent === 'function') {
        const cleanUa = security.cleanGuestUserAgent(wc.getUserAgent());
        if (cleanUa) wc.setUserAgent(cleanUa);
      }
      wc.on('will-navigate', (e, url) => {
        if (/installer|\.exe(\?|$)|ugapk|apk\.cn|down\.load/i.test(String(url))) e.preventDefault();
      });
      if (typeof wc.setWindowOpenHandler === 'function') {
        wc.setWindowOpenHandler((details) => {
          const u = String((details && details.url) || '');
          if (!/^https?:/i.test(u) || /installer|\.exe(\?|$)|ugapk|apk\.cn|down\.load/i.test(u)) {
            return { action: 'deny' };
          }
          return {
            action: 'allow',
            overrideBrowserWindowOptions: {
              width: 540,
              height: 700,
              autoHideMenuBar: true,
              title: '账号登录',
              webPreferences: {
                session: wc.session,
                sandbox: true,
                contextIsolation: true,
                nodeIntegration: false
              }
            }
          };
        });
      }
    }
  } catch (e) { void e; }
});

app.on('before-quit', () => {
  guestSessions.forEach((ses) => {
    try {
      if (ses && ses.cookies && typeof ses.cookies.flushStore === 'function') {
        ses.cookies.flushStore().catch(() => {});
      }
    } catch (e) { void e; }
  });
});

let startedUp = false;
function startUp() {
  if (startedUp) return;
  startedUp = true;
  config.mmark('whenReady');
  mediaMgr.readMediaDir();
  updateService.cleanupOldUpdateArtifacts();
  try { fs.mkdirSync(mediaMgr.getMediaDir(), { recursive: true }); } catch (e) { config.boot('MEDIA-DIR ' + String((e && e.message) || e)); }
  protocol.handle('acmedia', mediaMgr.serveMedia);
  config.mmark('协议就位');

  const win = windowMgr.createWindow();
  config.mmark('已发导航');
  win.webContents.once('did-start-navigation', () => config.mmark('开始导航'));
  win.webContents.once('dom-ready', () => config.mmark('DOM就绪'));
  win.webContents.once('did-finish-load', () => config.mmark('load完'));
  win.webContents.on('render-process-gone', (e, d) => config.boot('RENDERER GONE ' + JSON.stringify(d)));
  win.webContents.on('did-fail-load', (e, code, text) => config.boot('FAIL-LOAD ' + code + ' ' + text));

  app.on('activate', () => {
    if (!windowMgr.mainWindows().length) windowMgr.createWindow();
  });
}

windowMgr.setupSingleInstanceAndLifecycle(startUp);
