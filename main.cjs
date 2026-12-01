'use strict';

const {
  app, BrowserWindow, ipcMain, clipboard, shell, session,
  webContents, protocol, net, dialog, nativeImage, safeStorage
} = require('electron');
const fs = require('fs');

const { initConfig } = require('./main/config.cjs');
const security = require('./main/security.cjs');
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
  config, security, mediaMgr, nodeMediaBytes,
  capHolding: captureService.capHolding,
  guards
});

const updateService = createUpdateService({
  app, net, config,
  getMainWindows: windowMgr.mainWindows,
  guards
});

app.on('web-contents-created', (event, wc) => {
  try {
    if (wc.session && wc.session !== session.defaultSession) {
      security.hardenGuestSession(wc.session, config.boot);
      if (typeof wc.getUserAgent === 'function' && typeof wc.setUserAgent === 'function') {
        const cleanUa = security.cleanGuestUserAgent(wc.getUserAgent());
        if (cleanUa) wc.setUserAgent(cleanUa);
      }
      wc.on('will-navigate', (e, url) => {
        if (/installer|\.exe(\?|$)|ugapk|apk\.cn|down\.load/i.test(String(url))) e.preventDefault();
      });
    }
  } catch (e) { void e; }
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
