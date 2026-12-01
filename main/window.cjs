'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { pathToFileURL } = require('url');

function createWindowManager({ app, BrowserWindow, config }) {
  function mainWindows() {
    return BrowserWindow.getAllWindows().filter((w) => w.__acMain && !w.isDestroyed());
  }

  function createWindow() {
    const win = new BrowserWindow({
      width: 1440,
      height: 900,
      minWidth: 960,
      minHeight: 600,
      backgroundColor: '#0a0a0a',
      autoHideMenuBar: true,
      title: config.APP_NAME,
      icon: config.APP_ICON,
      webPreferences: {
        preload: path.join(config.ROOT_DIR, 'preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webviewTag: true,
        backgroundThrottling: true,
        additionalArguments: ['--ac-dev=' + (config.IS_DEV ? '1' : '0')]
      }
    });

    const pageArg = (process.argv.find((a) => a.startsWith('--page=')) || '').slice(7);
    const pageFile = /^index[\w-]*\.html$/.test(pageArg) ? pageArg : 'index.html';
    config.mmark('建好窗口');
    win.loadFile(path.join(config.ROOT_DIR, pageFile));
    win.__acMain = true;

    win.webContents.on('will-navigate', (e, url) => {
      const u = String(url || '');
      if (/^about:blank/i.test(u)) return;
      const mine = pathToFileURL(config.ROOT_DIR).toString();
      if (/^file:/i.test(u) && u.indexOf(mine.replace(/\/+$/, '')) === 0) return;
      e.preventDefault();
      config.boot('MAIN-NAV-DENY ' + u.slice(0, 140));
    });

    win.on('closed', () => {
      if (!mainWindows().length) app.quit();
    });

    return win;
  }

  function setupSingleInstanceAndLifecycle(onStartUp) {
    const ACK = path.join(os.tmpdir(), 'ac-huabu-ack-' +
      crypto.createHash('md5').update(String(app.getPath('userData'))).digest('hex').slice(0, 10) + '.tmp');
    const START_AT = Date.now();
    const ackNow = () => { try { fs.writeFileSync(ACK, String(Date.now())); } catch (e) { void e; } };
    const ackSince = (t0) => { try { return fs.statSync(ACK).mtimeMs > t0; } catch (e) { return false; } };

    const ONLY = app.requestSingleInstanceLock();
    if (ONLY) {
      app.on('second-instance', () => {
        ackNow();
        const ws = mainWindows();
        if (!ws.length) {
          const w = createWindow();
          w.show(); w.focus();
          try { app.focus({ steal: true }); } catch (e) { void e; }
          config.boot('第二开来了但这边一扇画布窗口都没有 —— 当场补开一扇，并把它提到前面');
          return;
        }
        for (let i = 0; i < ws.length; i++) {
          if (ws[i].isMinimized()) ws[i].restore();
          ws[i].show();
          ws[i].focus();
        }
      });
    }

    app.whenReady().then(() => {
      if (ONLY) { onStartUp(); return; }
      const deadline = Date.now() + 2500;
      const waitAck = () => {
        if (ackSince(START_AT)) {
          config.boot('第二开已退：已开的那一开回应了（它的窗口已经提到前面）');
          app.quit();
          return;
        }
        if (Date.now() > deadline) {
          let why = '';
          try { const st = fs.statSync(ACK); why = '回执在但过期 mtime=' + Math.round(st.mtimeMs) + ' 起点=' + START_AT; }
          catch (e) { why = '没这张回执文件：' + ACK; }
          config.boot('第二开接管：2.5 秒没等到已开那一开的回应（' + why + '）—— 它八成僵住了，这一开自己起来把页面显示出来');
          onStartUp();
          return;
        }
        setTimeout(waitAck, 150);
      };
      waitAck();
    });

    app.on('window-all-closed', () => {
      if (process.platform !== 'darwin') app.quit();
    });
  }

  return {
    mainWindows,
    createWindow,
    setupSingleInstanceAndLifecycle
  };
}

module.exports = { createWindowManager };
