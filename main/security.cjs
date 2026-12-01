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

function hardenGuestSession(ses, logFn) {
  if (!ses || ses.__guestHard) return;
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
  hardenGuestSession,
  isMainSender,
  createIpcGuards
};
