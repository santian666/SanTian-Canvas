'use strict';

const path = require('path');
const { pathToFileURL } = require('url');

function accountPartition(id) {
  return 'persist:doubao-' + String(id || 'default').replace(/[^a-z0-9_-]/gi, '');
}

function cleanGuestUserAgent(ua) {
  return String(ua || '')
    .replace(/\s+Electron\/[^\s]+/gi, '')
    .replace(/\s+SanTian\s*Canvas\/[^\s]+/gi, '')
    .replace(/\s+wuxian-huabu\/[^\s]+/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function buildGuestClientHints(chromeVersion, platform) {
  const full = String(chromeVersion || (typeof process !== 'undefined' && process.versions && process.versions.chrome) || '130.0.6723.191');
  const major = full.split('.')[0] || '130';
  const plat = platform || (typeof process !== 'undefined' ? process.platform : 'win32');
  const secChUaPlatform = plat === 'darwin' ? '"macOS"' : plat === 'linux' ? '"Linux"' : '"Windows"';
  return {
    major,
    full,
    secChUa: '"Chromium";v="' + major + '", "Google Chrome";v="' + major + '", "Not?A_Brand";v="99"',
    secChUaFullVersionList: '"Chromium";v="' + full + '", "Google Chrome";v="' + full + '", "Not?A_Brand";v="99.0.0.0"',
    secChUaPlatform,
    secChUaMobile: '?0',
    acceptLanguage: 'zh-CN,zh;q=0.9,en;q=0.8'
  };
}

function setHeaderInsensitive(headers, name, value, onlyIfPresent) {
  if (!headers) return;
  const lower = name.toLowerCase();
  const keys = Object.keys(headers);
  for (let i = 0; i < keys.length; i++) {
    if (keys[i].toLowerCase() === lower) {
      headers[keys[i]] = value;
      return;
    }
  }
  if (!onlyIfPresent) headers[name] = value;
}

function getHeaderInsensitive(headers, name) {
  if (!headers) return '';
  const lower = name.toLowerCase();
  const keys = Object.keys(headers);
  for (let i = 0; i < keys.length; i++) {
    if (keys[i].toLowerCase() === lower) return String(headers[keys[i]] || '');
  }
  return '';
}

function hardenGuestSession(ses, logFn, opts) {
  if (!ses) return;
  if (!ses.__guestHard) {
    ses.__guestHard = true;
    try {
      if (typeof ses.getUserAgent === 'function' && typeof ses.setUserAgent === 'function') {
        const cleanUa = cleanGuestUserAgent(ses.getUserAgent());
        if (cleanUa) ses.setUserAgent(cleanUa);
      }
    } catch (e) {
      if (logFn) logFn('UA-CLEAN-FAIL ' + String((e && e.message) || e));
    }
    ses.on('will-download', (event) => { event.preventDefault(); });
    const GUEST_OK = { fullscreen: 1, 'clipboard-sanitized-write': 1, media: 1 };
    try {
      ses.setPermissionRequestHandler((wc, permission, cb, details) => {
        if (!GUEST_OK[permission]) {
          if (logFn) logFn('GUEST-PERM-DENY ' + permission + ' ' + String((details && details.requestingUrl) || '').slice(0, 120));
          cb(false);
          return;
        }
        cb(true);
      });
      ses.setPermissionCheckHandler((wc, permission) => !!GUEST_OK[permission]);
    } catch (e) {
      if (logFn) logFn('PERM-HANDLER-FAIL ' + String((e && e.message) || e));
    }
  }

  if (opts && opts.guestPreloadPath && !ses.__guestPreloadSet && typeof ses.setPreloads === 'function') {
    ses.__guestPreloadSet = true;
    try {
      const cur = typeof ses.getPreloads === 'function' ? ses.getPreloads() : [];
      if (cur.indexOf(opts.guestPreloadPath) < 0) {
        ses.setPreloads(cur.concat([opts.guestPreloadPath]));
      }
    } catch (e) {
      if (logFn) logFn('PRELOAD-SET-FAIL ' + String((e && e.message) || e));
    }
  }

  if (!ses.__guestHdrs && ses.webRequest && typeof ses.webRequest.onBeforeSendHeaders === 'function') {
    ses.__guestHdrs = true;
    const hints = buildGuestClientHints();
    try {
      ses.webRequest.onBeforeSendHeaders((details, callback) => {
        const headers = Object.assign({}, details.requestHeaders || {});
        const ua = getHeaderInsensitive(headers, 'User-Agent');
        if (ua) setHeaderInsensitive(headers, 'User-Agent', cleanGuestUserAgent(ua), true);
        setHeaderInsensitive(headers, 'Sec-CH-UA', hints.secChUa, true);
        setHeaderInsensitive(headers, 'Sec-CH-UA-Full-Version-List', hints.secChUaFullVersionList, true);
        setHeaderInsensitive(headers, 'Sec-CH-UA-Platform', hints.secChUaPlatform, true);
        const lang = getHeaderInsensitive(headers, 'Accept-Language').trim();
        if (!lang || /^zh-CN$/i.test(lang)) {
          setHeaderInsensitive(headers, 'Accept-Language', hints.acceptLanguage, false);
        }
        callback({ cancel: false, requestHeaders: headers });
      });
    } catch (e) {
      if (logFn) logFn('HDR-HOOK-FAIL ' + String((e && e.message) || e));
    }
  }

  if (opts && typeof opts.onCookiesChanged === 'function' && !ses.__guestCookieWatch && ses.cookies && typeof ses.cookies.on === 'function') {
    ses.__guestCookieWatch = true;
    let timer = 0;
    ses.cookies.on('changed', () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = 0;
        try { opts.onCookiesChanged(ses); } catch (e) { void e; }
      }, 2000);
    });
  }
}

function isMainSender(event, getMainWindows, appRootDir) {
  if (!event || !event.sender) return false;
  const wins = typeof getMainWindows === 'function' ? getMainWindows() : [];
  let matchesWindow = false;
  for (let i = 0; i < wins.length; i++) {
    const w = wins[i];
    if (w && w.__acMain && w.webContents === event.sender) {
      matchesWindow = true;
      break;
    }
  }
  if (!matchesWindow) return false;
  const frameUrl = String((event.senderFrame && event.senderFrame.url) || '');
  if (!/^file:\/\//i.test(frameUrl)) return false;
  if (!appRootDir) return true;
  const rootUrl = pathToFileURL(path.resolve(appRootDir)).toString().replace(/\/+$/, '').toLowerCase();
  return frameUrl.toLowerCase().indexOf(rootUrl) === 0;
}

function createIpcGuards(ipcMain, getMainWindows, appRootDir, logFn) {
  function check(event, channel) {
    if (isMainSender(event, getMainWindows, appRootDir)) return true;
    const frameUrl = String((event && event.senderFrame && event.senderFrame.url) || 'unknown');
    if (logFn) logFn('IPC-DENY ' + channel + ' from ' + frameUrl.slice(0, 140));
    return false;
  }

  function handleMain(channel, handler) {
    ipcMain.handle(channel, (event, ...args) => {
      if (!check(event, channel)) {
        return Promise.reject(new Error('IPC denied: unauthorized sender'));
      }
      return Promise.resolve().then(() => handler(event, ...args));
    });
  }

  function onMain(channel, handler) {
    ipcMain.on(channel, (event, ...args) => {
      if (!check(event, channel)) {
        if (event && 'returnValue' in event) {
          event.returnValue = { ok: false, error: 'IPC denied: unauthorized sender' };
        }
        return;
      }
      return handler(event, ...args);
    });
  }

  return { handleMain, onMain, check };
}

module.exports = {
  accountPartition,
  cleanGuestUserAgent,
  buildGuestClientHints,
  hardenGuestSession,
  isMainSender,
  createIpcGuards
};
