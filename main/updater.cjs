'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const DEFAULT_UPDATE_REPO = 'santian666/SanTian-Canvas';
const CHECK_TIMEOUT_MS = 10000;
const DOWNLOAD_TIMEOUT_MS = 10 * 60 * 1000;
const MAX_API_JSON_BYTES = 4 * 1024 * 1024;
const MAX_DOWNLOAD_BYTES = 500 * 1024 * 1024;

function isTrustedGitHubDownloadHost(host) {
  const h = String(host || '').trim().toLowerCase();
  if (!h) return false;
  if (h === 'github.com' || h === 'api.github.com' || h === 'codeload.github.com') return true;
  if (h.endsWith('.githubusercontent.com') || h.endsWith('.github.com')) return true;
  return false;
}

function validateTrustedUpdateURL(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch (err) {
    throw new Error('更新地址无效：' + String((err && err.message) || err));
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('拒绝非 HTTPS 更新下载地址：' + parsed.protocol);
  }
  if (!isTrustedGitHubDownloadHost(parsed.hostname)) {
    throw new Error('拒绝非官方 GitHub 域名的更新下载地址：' + parsed.hostname);
  }
  return parsed.toString();
}

function compareSemver(v1, v2) {
  const norm = (s) => String(s || '').trim().replace(/^v/i, '').split('-')[0].split('.');
  const a = norm(v1);
  const b = norm(v2);
  const max = Math.max(a.length, b.length);
  for (let i = 0; i < max; i++) {
    const n1 = parseInt(a[i] || '0', 10) || 0;
    const n2 = parseInt(b[i] || '0', 10) || 0;
    if (n1 > n2) return 1;
    if (n1 < n2) return -1;
  }
  return 0;
}

function parseExpectedSHA256Digest(digest) {
  let s = String(digest || '').trim().toLowerCase();
  if (!s) return null;
  if (s.startsWith('sha256:')) s = s.slice(7);
  if (!/^[0-9a-f]{64}$/.test(s)) return null;
  return s;
}

function verifyFileSHA256(filePath, expectedDigest) {
  const want = parseExpectedSHA256Digest(expectedDigest);
  if (!want) return Promise.resolve(true);
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const rs = fs.createReadStream(filePath);
    rs.on('data', (chunk) => hash.update(chunk));
    rs.on('error', reject);
    rs.on('end', () => {
      const got = hash.digest('hex').toLowerCase();
      if (got !== want) {
        reject(new Error(`更新包 SHA-256 校验失败（期望 ${want.slice(0, 12)}，实际 ${got.slice(0, 12)}）`));
        return;
      }
      resolve(true);
    });
  });
}

function pickReleaseAsset(assets) {
  const list = Array.isArray(assets) ? assets : [];
  const tryMatch = (preferKeywords) => {
    for (const asset of list) {
      if (!asset || !asset.name || !asset.browser_download_url) continue;
      const lower = String(asset.name).toLowerCase();
      if (!lower.endsWith('.exe')) continue;
      if (preferKeywords && !/(setup|santian|canvas|windows|x64)/i.test(lower)) continue;
      try {
        validateTrustedUpdateURL(asset.browser_download_url);
        return {
          name: String(asset.name),
          downloadUrl: String(asset.browser_download_url),
          size: Number(asset.size) || 0,
          digest: String(asset.digest || '').trim()
        };
      } catch (e) { void e; }
    }
    return null;
  };
  return tryMatch(true) || tryMatch(false);
}

function formatSpeed(bytesPerSec) {
  if (!(bytesPerSec > 0)) return '';
  if (bytesPerSec >= 1024 * 1024) return (bytesPerSec / (1024 * 1024)).toFixed(2) + ' MB/s';
  return (bytesPerSec / 1024).toFixed(1) + ' KB/s';
}

function createUpdateService({ app, net, config, getMainWindows, guards }) {
  const repo = DEFAULT_UPDATE_REPO;
  let lastInfo = null;
  let isUpdating = false;

  function updatesDir() {
    return path.join(app.getPath('userData'), 'updates');
  }

  function emitProgress(payload) {
    const wins = typeof getMainWindows === 'function' ? getMainWindows() : [];
    for (let i = 0; i < wins.length; i++) {
      const w = wins[i];
      if (w && !w.isDestroyed() && w.webContents && !w.webContents.isDestroyed()) {
        try { w.webContents.send('desktop:updateProgress', payload); } catch (e) { void e; }
      }
    }
  }

  function getHeader(headers, name) {
    if (!headers || !name) return '';
    const target = String(name).toLowerCase();
    for (const k of Object.keys(headers)) {
      if (String(k).toLowerCase() === target) {
        const v = headers[k];
        return Array.isArray(v) ? v.join(', ') : String(v || '');
      }
    }
    return '';
  }

  function requestTrusted(rawUrl, init, timeoutMs) {
    const startUrl = validateTrustedUpdateURL(rawUrl);
    const headers = Object.assign({ 'User-Agent': 'SanTian-Canvas/' + app.getVersion() }, (init && init.headers) || {});
    return new Promise((resolve, reject) => {
      let hops = 0;
      let settled = false;
      let timer = null;
      let abortedByTimeout = false;

      const req = net.request({
        method: (init && init.method) || 'GET',
        url: startUrl,
        redirect: 'manual'
      });

      for (const k of Object.keys(headers)) {
        if (headers[k] != null) req.setHeader(k, String(headers[k]));
      }

      const clearTimer = () => {
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
      };

      const resetTimer = (ms) => {
        clearTimer();
        if (ms > 0) {
          timer = setTimeout(() => {
            abortedByTimeout = true;
            try { req.abort(); } catch (e) { void e; }
            if (!settled) {
              settled = true;
              reject(new Error('请求超时'));
            }
          }, ms);
        }
      };

      req.on('redirect', (_statusCode, _method, redirectUrl) => {
        hops++;
        if (hops > 10) {
          clearTimer();
          if (!settled) {
            settled = true;
            reject(new Error('更新请求重定向次数过多'));
          }
          try { req.abort(); } catch (e) { void e; }
          return;
        }
        try {
          validateTrustedUpdateURL(redirectUrl);
        } catch (err) {
          clearTimer();
          if (!settled) {
            settled = true;
            reject(err);
          }
          try { req.abort(); } catch (e) { void e; }
          return;
        }
        resetTimer(timeoutMs);
        try {
          req.followRedirect();
        } catch (err) {
          clearTimer();
          if (!settled) {
            settled = true;
            reject(err);
          }
        }
      });

      req.on('response', (res) => {
        if (settled) return;
        settled = true;
        resolve({
          status: res.statusCode,
          ok: res.statusCode >= 200 && res.statusCode < 300,
          headers: res.headers || {},
          response: res,
          req,
          clearTimer,
          touchTimer: resetTimer
        });
      });

      req.on('error', (err) => {
        clearTimer();
        if (!settled) {
          settled = true;
          reject(abortedByTimeout ? new Error('请求超时') : err);
        }
      });

      req.on('abort', () => {
        clearTimer();
        if (!settled) {
          settled = true;
          reject(new Error(abortedByTimeout ? '请求超时' : '请求已中止'));
        }
      });

      resetTimer(timeoutMs);
      req.end();
    });
  }

  function readResponseText(resObj, maxBytes) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let total = 0;
      let done = false;
      const finishErr = (err) => {
        if (done) return;
        done = true;
        resObj.clearTimer();
        try { resObj.req.abort(); } catch (e) { void e; }
        reject(err);
      };
      resObj.response.on('data', (chunk) => {
        const buf = Buffer.from(chunk);
        total += buf.length;
        if (total > maxBytes) {
          finishErr(new Error('发布信息体积超过限制'));
          return;
        }
        chunks.push(buf);
      });
      resObj.response.on('end', () => {
        if (done) return;
        done = true;
        resObj.clearTimer();
        resolve(Buffer.concat(chunks).toString('utf8'));
      });
      resObj.response.on('error', finishErr);
      resObj.response.on('aborted', () => finishErr(new Error('响应连接中断')));
    });
  }

  function cleanupOldUpdateArtifacts() {
    try {
      const dir = updatesDir();
      const targetFile = path.join(dir, 'target_version.txt');
      if (!fs.existsSync(targetFile)) return;
      const targetVer = fs.readFileSync(targetFile, 'utf8').trim();
      if (targetVer && compareSemver(app.getVersion(), targetVer) >= 0) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    } catch (e) { void e; }
  }

  async function checkUpdate() {
    const curVer = String(app.getVersion() || '1.0.0').replace(/^v/i, '');
    const apiUrl = `https://api.github.com/repos/${repo}/releases/latest`;
    let res;
    try {
      res = await requestTrusted(apiUrl, {
        headers: { Accept: 'application/vnd.github+json' }
      }, CHECK_TIMEOUT_MS);
    } catch (err) {
      const msg = '检查软件更新失败：' + String((err && err.message) || err);
      return {
        available: false,
        currentVersion: curVer,
        latestVersion: '',
        status: 'check_failed',
        message: msg
      };
    }

    if (res.status === 404) {
      res.clearTimer();
      try { res.req.abort(); } catch (e) { void e; }
      const info = {
        available: false,
        currentVersion: curVer,
        latestVersion: '',
        status: 'already_latest',
        message: '线上暂未发布新版本'
      };
      lastInfo = info;
      return info;
    }

    if (!res.ok) {
      res.clearTimer();
      try { res.req.abort(); } catch (e) { void e; }
      return {
        available: false,
        currentVersion: curVer,
        latestVersion: '',
        status: 'check_failed',
        message: 'GitHub API 返回状态码 ' + res.status
      };
    }

    let rawText = '';
    try {
      rawText = await readResponseText(res, MAX_API_JSON_BYTES);
    } catch (err) {
      return {
        available: false,
        currentVersion: curVer,
        status: 'check_failed',
        message: String((err && err.message) || err)
      };
    }
    if (Buffer.byteLength(rawText, 'utf8') > MAX_API_JSON_BYTES) {
      return {
        available: false,
        currentVersion: curVer,
        status: 'check_failed',
        message: '发布信息体积超过限制'
      };
    }

    let release;
    try {
      release = JSON.parse(rawText);
    } catch (err) {
      return {
        available: false,
        currentVersion: curVer,
        status: 'check_failed',
        message: '解析发布信息失败'
      };
    }

    const latestTag = String(release.tag_name || '').trim();
    const latestVer = latestTag.replace(/^v/i, '');
    const picked = pickReleaseAsset(release.assets);
    const available = compareSemver(latestVer, curVer) > 0 && !!picked;

    const info = {
      available,
      currentVersion: curVer,
      latestVersion: latestTag || latestVer,
      releaseNotes: String(release.body || ''),
      downloadUrl: picked ? picked.downloadUrl : '',
      assetName: picked ? picked.name : '',
      assetSize: picked ? picked.size : 0,
      assetDigest: picked ? picked.digest : '',
      publishedAt: String(release.published_at || ''),
      htmlUrl: String(release.html_url || `https://github.com/${repo}/releases`),
      status: available ? 'update_available' : 'already_latest',
      message: available ? '发现新版本 ' + (latestTag || 'v' + latestVer) : '当前已是最新版本'
    };
    lastInfo = info;
    return info;
  }

  async function isValidCachedInstaller(filePath, expectedSize, expectedDigest) {
    let st;
    try { st = fs.statSync(filePath); } catch (e) { return false; }
    if (!st.isFile() || st.size <= 0) return false;
    if (expectedSize > 0 && st.size !== expectedSize) return false;
    try {
      await verifyFileSHA256(filePath, expectedDigest);
      return true;
    } catch (e) {
      return false;
    }
  }

  async function downloadInstaller(url, destPath, expectedSize, expectedDigest) {
    validateTrustedUpdateURL(url);
    for (let attempt = 0; attempt < 2; attempt++) {
      let existingSize = 0;
      if (attempt === 0) {
        try {
          const st = fs.statSync(destPath);
          if (st.isFile() && st.size > 0 && (expectedSize <= 0 || st.size < expectedSize)) {
            existingSize = st.size;
          } else if (st.isFile()) {
            fs.unlinkSync(destPath);
          }
        } catch (e) { void e; }
      }

      const headers = {};
      if (existingSize > 0) headers.Range = `bytes=${existingSize}-`;

      const res = await requestTrusted(url, { headers }, DOWNLOAD_TIMEOUT_MS);
      if (res.status === 416 && attempt === 0) {
        res.clearTimer();
        try { res.req.abort(); } catch (e) { void e; }
        try { fs.unlinkSync(destPath); } catch (e) { void e; }
        continue;
      }

      let append = false;
      let total = 0;
      let downloaded = 0;
      const contentLen = Number(getHeader(res.headers, 'content-length')) || 0;

      if (res.status === 206 && existingSize > 0) {
        append = true;
        downloaded = existingSize;
        total = contentLen > 0 ? existingSize + contentLen : expectedSize;
      } else if (res.status === 200) {
        append = false;
        downloaded = 0;
        total = contentLen > 0 ? contentLen : expectedSize;
      } else {
        res.clearTimer();
        try { res.req.abort(); } catch (e) { void e; }
        throw new Error('下载服务器返回状态码 ' + res.status);
      }

      if (total > MAX_DOWNLOAD_BYTES || downloaded >= MAX_DOWNLOAD_BYTES) {
        res.clearTimer();
        try { res.req.abort(); } catch (e) { void e; }
        try { fs.unlinkSync(destPath); } catch (e) { void e; }
        throw new Error('更新文件大小超过 500MB 安全限制');
      }

      const ws = fs.createWriteStream(destPath, { flags: append ? 'a' : 'w', mode: 0o600 });
      let lastEmitAt = Date.now();
      let lastEmitBytes = downloaded;
      let writtenThisRun = 0;
      const limit = MAX_DOWNLOAD_BYTES - downloaded;

      try {
        await new Promise((resolve, reject) => {
          let settledStream = false;
          const failStream = (err) => {
            if (settledStream) return;
            settledStream = true;
            res.clearTimer();
            try { res.req.abort(); } catch (e) { void e; }
            try { ws.destroy(); } catch (e) { void e; }
            reject(err);
          };

          res.touchTimer(60000);

          res.response.on('data', (value) => {
            if (settledStream) return;
            res.touchTimer(60000);
            const chunk = Buffer.from(value);
            writtenThisRun += chunk.length;
            if (writtenThisRun > limit) {
              failStream(new Error('更新文件大小超过安全限制'));
              return;
            }
            downloaded += chunk.length;
            if (!ws.write(chunk)) {
              try { res.response.pause(); } catch (e) { void e; }
              ws.once('drain', () => {
                if (!settledStream) {
                  try { res.response.resume(); } catch (e) { void e; }
                }
              });
            }
            const now = Date.now();
            if (now - lastEmitAt >= 200 || (total > 0 && downloaded >= total)) {
              const elapsedSec = (now - lastEmitAt) / 1000;
              const speedString = elapsedSec > 0 ? formatSpeed((downloaded - lastEmitBytes) / elapsedSec) : '';
              const percent = total > 0 ? Math.min(100, (downloaded / total) * 100) : 0;
              lastEmitAt = now;
              lastEmitBytes = downloaded;
              emitProgress({
                phase: 'downloading',
                percent,
                bytes: downloaded,
                total,
                speedString,
                message: `正在下载：${percent.toFixed(1)}%${speedString ? ' (' + speedString + ')' : ''}`
              });
            }
          });

          res.response.on('end', () => {
            if (settledStream) return;
            res.clearTimer();
            ws.end();
          });

          res.response.on('error', failStream);
          res.response.on('aborted', () => failStream(new Error('下载连接被中断')));
          ws.on('error', failStream);
          ws.on('finish', () => {
            if (settledStream) return;
            settledStream = true;
            res.clearTimer();
            resolve();
          });
        });
      } catch (err) {
        res.clearTimer();
        try { ws.destroy(); } catch (e) { void e; }
        if (!append) { try { fs.unlinkSync(destPath); } catch (e) { void e; } }
        throw err;
      }

      try {
        await verifyFileSHA256(destPath, expectedDigest);
      } catch (err) {
        try { fs.unlinkSync(destPath); } catch (e) { void e; }
        throw err;
      }
      return;
    }
    throw new Error('下载更新包失败：断点续传范围无效');
  }

  async function applyUpdate() {
    if (isUpdating) return { ok: false, error: '软件更新正在进行中，请勿重复操作' };
    isUpdating = true;
    try {
      const info = await checkUpdate();
      if (info.status === 'check_failed') {
        return { ok: false, error: info.message || '检查更新失败' };
      }
      if (!info.available || !info.downloadUrl) {
        return { ok: false, error: '当前已是最新版本或未检测到可安装更新包' };
      }

      const dir = updatesDir();
      fs.mkdirSync(dir, { recursive: true });
      const safeName = path.basename(info.assetName || 'SanTian-Canvas-Setup.exe').replace(/[^A-Za-z0-9._-]/g, '_') || 'SanTian-Canvas-Setup.exe';
      const destPath = path.join(dir, safeName);
      const targetVerPath = path.join(dir, 'target_version.txt');

      let savedVer = '';
      try { savedVer = fs.readFileSync(targetVerPath, 'utf8').trim(); } catch (e) { void e; }

      if (savedVer === info.latestVersion && await isValidCachedInstaller(destPath, info.assetSize, info.assetDigest)) {
        emitProgress({
          phase: 'downloading',
          percent: 100,
          bytes: info.assetSize,
          total: info.assetSize,
          speedString: '本地缓存',
          message: '检测到本地已缓存完整安装包且校验通过，准备安装...'
        });
      } else {
        emitProgress({
          phase: 'downloading',
          percent: 0,
          bytes: 0,
          total: info.assetSize || 0,
          speedString: '',
          message: '正在连接 GitHub 下载更新包...'
        });
        await downloadInstaller(info.downloadUrl, destPath, info.assetSize, info.assetDigest);
        fs.writeFileSync(targetVerPath, info.latestVersion, 'utf8');
      }

      emitProgress({
        phase: 'applying',
        percent: 100,
        bytes: info.assetSize,
        total: info.assetSize,
        speedString: '',
        message: '更新包已就绪，正在启动安装程序并退出当前版本...'
      });

      if (config && config.boot) config.boot('UPDATER launch ' + destPath);
      const child = spawn(destPath, [], {
        detached: true,
        stdio: 'ignore',
        windowsHide: false
      });
      child.unref();

      setTimeout(() => {
        try { app.quit(); } catch (e) { process.exit(0); }
      }, 300);

      return { ok: true, info, installerPath: destPath };
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err) };
    } finally {
      isUpdating = false;
    }
  }

  guards.handleMain('desktop:updateCheck', () => checkUpdate());
  guards.handleMain('desktop:updateApply', () => applyUpdate());
  guards.handleMain('desktop:updateLastInfo', () => ({ info: lastInfo, isUpdating }));

  return {
    cleanupOldUpdateArtifacts,
    checkUpdate,
    downloadInstaller,
    applyUpdate
  };
}

module.exports = {
  DEFAULT_UPDATE_REPO,
  MAX_DOWNLOAD_BYTES,
  isTrustedGitHubDownloadHost,
  validateTrustedUpdateURL,
  compareSemver,
  parseExpectedSHA256Digest,
  verifyFileSHA256,
  pickReleaseAsset,
  createUpdateService
};
