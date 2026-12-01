'use strict';

const { webFrame } = require('electron');

const chromeVer = String(process.versions.chrome || '130.0.6723.191');
const majorVer = chromeVer.split('.')[0] || '130';

const shimScript = `(function () {
  try {
    if (!window.chrome) window.chrome = {};
    if (!window.chrome.runtime) {
      window.chrome.runtime = {
        OnInstalledReason: { INSTALL: 'install', UPDATE: 'update', CHROME_UPDATE: 'chrome_update', SHARED_MODULE_UPDATE: 'shared_module_update' },
        OnRestartRequiredReason: { APP_UPDATE: 'app_update', OS_UPDATE: 'os_update', PERIODIC: 'periodic' },
        PlatformArch: { ARM: 'arm', ARM64: 'arm64', X86_32: 'x86-32', X86_64: 'x86-64' },
        PlatformOs: { MAC: 'mac', WIN: 'win', ANDROID: 'android', CROS: 'cros', LINUX: 'linux', OPENBSD: 'openbsd' },
        connect: function () {},
        sendMessage: function () {}
      };
    }
    if (!window.chrome.app) {
      window.chrome.app = {
        isInstalled: false,
        InstallState: { DISABLED: 'disabled', INSTALLED: 'installed', NOT_INSTALLED: 'not_installed' },
        RunningState: { CANNOT_RUN: 'cannot_run', READY_TO_RUN: 'ready_to_run', RUNNING: 'running' }
      };
    }
    if (typeof window.chrome.csi !== 'function') {
      window.chrome.csi = function () {
        var now = Date.now();
        return { startE: now, onloadT: now, pageT: performance.now(), tran: 15 };
      };
    }
    if (typeof window.chrome.loadTimes !== 'function') {
      window.chrome.loadTimes = function () {
        var sec = Date.now() / 1000;
        return { requestTime: sec, startLoadTime: sec, finishLoadTime: sec, wasFetchedViaSpdy: true, connectionInfo: 'h2' };
      };
    }

    if (typeof NavigatorUAData !== 'undefined' && NavigatorUAData.prototype) {
      try {
        var uadProto = NavigatorUAData.prototype;
        var brands = [
          { brand: 'Chromium', version: ${JSON.stringify(majorVer)} },
          { brand: 'Google Chrome', version: ${JSON.stringify(majorVer)} },
          { brand: 'Not?A_Brand', version: '99' }
        ];
        var fullList = [
          { brand: 'Chromium', version: ${JSON.stringify(chromeVer)} },
          { brand: 'Google Chrome', version: ${JSON.stringify(chromeVer)} },
          { brand: 'Not?A_Brand', version: '99.0.0.0' }
        ];
        var desc = Object.getOwnPropertyDescriptor(uadProto, 'brands');
        if (!desc || desc.configurable) {
          Object.defineProperty(uadProto, 'brands', {
            get: function () { return brands.slice(); },
            configurable: true
          });
        }
        if (typeof uadProto.getHighEntropyValues === 'function') {
          var origHigh = uadProto.getHighEntropyValues;
          uadProto.getHighEntropyValues = function (hints) {
            return origHigh.call(this, hints).then(function (res) {
              var out = Object.assign({}, res || {});
              if ('brands' in out || (Array.isArray(hints) && hints.indexOf('brands') >= 0)) out.brands = brands.slice();
              if ('fullVersionList' in out || (Array.isArray(hints) && hints.indexOf('fullVersionList') >= 0)) out.fullVersionList = fullList.slice();
              return out;
            });
          };
        }
        if (typeof uadProto.toJSON === 'function') {
          var origJson = uadProto.toJSON;
          uadProto.toJSON = function () {
            var out = Object.assign({}, origJson.call(this) || {});
            out.brands = brands.slice();
            return out;
          };
        }
      } catch (e) { /* keep native userAgentData if sealed */ }
    }

    if (typeof Navigator !== 'undefined' && Navigator.prototype) {
      try {
        var langs = Array.isArray(navigator.languages) ? navigator.languages : [];
        if (langs.length && langs[0] === 'zh-CN' && langs.indexOf('en') < 0) {
          var ldesc = Object.getOwnPropertyDescriptor(Navigator.prototype, 'languages');
          if (!ldesc || ldesc.configurable) {
            Object.defineProperty(Navigator.prototype, 'languages', {
              get: function () { return ['zh-CN', 'zh', 'en']; },
              configurable: true
            });
          }
        }
      } catch (e) { /* ignore */ }
    }
  } catch (e) { /* silent guest shim */ }
})();`;

try {
  webFrame.executeJavaScript(shimScript);
} catch (e) { /* ignore early frame error */ }
