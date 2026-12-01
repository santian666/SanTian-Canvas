'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const HTTP_MS = { post: 240000, get: 30000, bytes: 60000 };

function abortAfter(ms) {
  const n = Math.max(1000, +ms || 0) || HTTP_MS.post;
  try { return { signal: AbortSignal.timeout(n), ms: n }; } catch (e) { return { signal: undefined, ms: n }; }
}

function whyFailed(err, ms) {
  const name = String((err && err.name) || ''), msg = String((err && err.message) || err);
  if (name === 'TimeoutError' || /timeout|timed out/i.test(name + msg)) {
    return '等不到回音（' + Math.round(ms / 1000) + ' 秒超时：这一发可能已经计费，先去服务商后台看一眼再重发）';
  }
  return msg;
}

function registerNetAndFilesIpc({
  app, BrowserWindow, clipboard, shell, net, dialog, nativeImage, safeStorage,
  config, mediaMgr, extOfMime, projectsStore, getMainWindows, guards
}) {
  async function fetchBytes(url, headers) {
    const h = Object.assign({ Referer: config.DOUBAO_HOST + '/', Accept: '*/*' }, headers || {});
    let why = '';
    try {
      const res = await net.fetch(url, { headers: h });
      if (res.ok) return { buf: Buffer.from(await res.arrayBuffer()), type: res.headers.get('content-type') || '' };
      why = 'HTTP ' + res.status;
    } catch (err) { why = String((err && err.message) || err); }
    try {
      const res = await fetch(url, { headers: h });
      if (!res.ok) return { error: why || ('HTTP ' + res.status) };
      return { buf: Buffer.from(await res.arrayBuffer()), type: res.headers.get('content-type') || '' };
    } catch (err) {
      return { error: (why ? why + '；' : '') + String((err && err.message) || err) };
    }
  }

  async function nodeMediaBytes(src) {
    const s = String(src || '');
    if (/^acmedia:\/\//i.test(s)) {
      const file = mediaMgr.localMediaFile(s);
      if (!file) throw new Error('本地媒体文件名不合法');
      return fs.readFileSync(file);
    }
    if (/^data:/i.test(s)) {
      const i = s.indexOf(',');
      if (i < 0 || !/;base64$/i.test(s.slice(0, i))) throw new Error('不是 base64 数据');
      return Buffer.from(s.slice(i + 1), 'base64');
    }
    if (/^https?:\/\//i.test(s)) {
      const got = await fetchBytes(s);
      if (got.error) throw new Error(got.error);
      return got.buf;
    }
    throw new Error('无法识别的媒体地址');
  }

  function fileInDownloads(dir, name, fallback) {
    const safe = String(name || fallback).replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(-120) || fallback;
    fs.mkdirSync(dir, { recursive: true });
    let file = path.join(dir, safe), n = 1;
    while (fs.existsSync(file)) {
      const ext = path.extname(safe), stem = path.basename(safe, ext);
      file = path.join(dir, stem + ' (' + (++n) + ')' + ext);
      if (n > 50) break;
    }
    return { dir, file };
  }

  function downloadsDir() {
    const dir = app.getPath('downloads');
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  guards.handleMain('desktop:readClipboardImage', () => {
    const img = clipboard.readImage();
    if (img.isEmpty()) return null;
    return img.toDataURL();
  });

  guards.handleMain('desktop:hasClipboardText', () => !!clipboard.readText().trim());
  guards.handleMain('desktop:recipe', () => config.readRecipeFile());
  guards.handleMain('desktop:readClipboardText', () => clipboard.readText());

  guards.onMain('desktop:secret', (event, msg) => {
    const op = msg && msg.op === 'dec' ? 'dec' : (msg && msg.op === 'enc' ? 'enc' : '');
    const text = String((msg && msg.text) || '');
    if (!op) { event.returnValue = { ok: false, why: '只认 enc / dec' }; return; }
    let av = false;
    try { av = !!(safeStorage && safeStorage.isEncryptionAvailable()); } catch (e) { av = false; }
    if (!av) { event.returnValue = { ok: false, plain: true, why: '这台机器的系统钥匙环用不了' }; return; }
    try {
      event.returnValue = op === 'enc'
        ? { ok: true, data: safeStorage.encryptString(text).toString('base64') }
        : { ok: true, text: safeStorage.decryptString(Buffer.from(text, 'base64')) };
    } catch (err) {
      event.returnValue = { ok: false, why: String((err && err.message) || err) };
    }
  });

  guards.handleMain('desktop:httpPost', async (event, url, headers, body, timeoutMs) => {
    const sig = abortAfter(timeoutMs || HTTP_MS.post);
    try {
      const res = await fetch(url, { method: 'POST', headers, body, signal: sig.signal });
      const text = await res.text();
      return { ok: res.ok, status: res.status, text };
    } catch (err) {
      return { ok: false, status: 0, text: whyFailed(err, sig.ms), timeout: sig.signal ? sig.signal.aborted === true : false };
    }
  });

  guards.handleMain('desktop:httpGet', async (event, url, headers, timeoutMs) => {
    const sig = abortAfter(timeoutMs || HTTP_MS.get);
    try {
      const res = await fetch(url, { method: 'GET', headers: headers || {}, signal: sig.signal });
      const text = await res.text();
      return { ok: res.ok, status: res.status, text };
    } catch (err) {
      return { ok: false, status: 0, text: whyFailed(err, sig.ms), timeout: sig.signal ? sig.signal.aborted === true : false };
    }
  });

  guards.handleMain('desktop:fetchAsDataUrl', async (event, url, opts) => {
    const sig = abortAfter((opts && opts.timeoutMs) || HTTP_MS.bytes);
    try {
      const init = { signal: sig.signal };
      if (opts && opts.referer) init.headers = { Referer: opts.referer, Accept: 'image/avif,image/webp,image/*,*/*' };
      const res = await fetch(url, init);
      if (!res.ok) return { error: 'HTTP ' + res.status };
      const buf = Buffer.from(await res.arrayBuffer());
      const type = (res.headers.get('content-type') || 'image/png').split(';')[0];
      if (!buf.length) return { error: '抓回来是 0 字节（' + (type || '未知类型') + '：那一页不给这个地址）' };
      return { src: 'data:' + type + ';base64,' + buf.toString('base64'), size: buf.length, type };
    } catch (err) {
      return { error: whyFailed(err, sig.ms) };
    }
  });

  guards.handleMain('desktop:saveMedia', async (event, url, ext, headers) => {
    try {
      if (!/^https?:/i.test(String(url || ''))) return { error: '地址不合法' };
      const got = await fetchBytes(url, headers);
      if (got.error) return { error: got.error };
      const buf = got.buf;
      if (!buf.length) return { error: '下载回来是空的' };
      if (buf.length > 300 * 1024 * 1024) return { error: '视频超过 300MB，不存本地' };
      const kind = got.type;
      const safeExt = /^[a-z0-9]{1,6}$/i.test(String(ext || '')) ? String(ext).toLowerCase()
        : (kind.indexOf('mp4') >= 0 ? 'mp4' : 'webm');
      const name = 'm' + Date.now().toString(36) + '-' + crypto.randomBytes(3).toString('hex') + '.' + safeExt;
      const mediaDir = mediaMgr.getMediaDir();
      fs.mkdirSync(mediaDir, { recursive: true });
      fs.writeFileSync(path.join(mediaDir, name), buf);
      return { src: 'acmedia://media/' + name, size: buf.length, type: kind, file: path.join(mediaDir, name) };
    } catch (err) {
      return { error: String((err && err.message) || err) };
    }
  });

  guards.handleMain('desktop:saveFile', async (event, name, src) => {
    try {
      const win = BrowserWindow.fromWebContents(event.sender);
      const safe = path.basename(String(name || 'media'));
      const ext = path.extname(safe).replace('.', '');
      const opts = { title: '导出到本地文件', defaultPath: path.join(app.getPath('downloads'), safe) };
      if (ext) opts.filters = [{ name: ext.toUpperCase(), extensions: [ext] }, { name: '所有文件', extensions: ['*'] }];
      const { canceled, filePath } = await dialog.showSaveDialog(win, opts);
      if (canceled || !filePath) return { canceled: true };
      const buf = await nodeMediaBytes(src);
      if (!buf.length) return { error: '内容为空' };
      fs.writeFileSync(filePath, buf);
      return { path: filePath, size: buf.length };
    } catch (err) {
      return { error: String((err && err.message) || err) };
    }
  });

  guards.handleMain('desktop:saveImage', async (event, src, mimeHint) => {
    try {
      const s = String(src || '');
      let buf, ext = extOfMime(mimeHint);
      if (/^data:/i.test(s)) {
        const i = s.indexOf(',');
        const mime = (s.slice(0, i).split(';')[0] || '').split(':')[1] || '';
        ext = extOfMime(mime) || ext || 'png';
        buf = Buffer.from(s.slice(i + 1), 'base64');
      } else if (/^https?:/i.test(s)) {
        const got = await fetchBytes(s, { Accept: 'image/avif,image/webp,image/*,*/*' });
        if (got.error) return { error: got.error };
        buf = got.buf;
        ext = extOfMime((got.type || '').split(';')[0]) || ext || 'png';
      } else if (/^image\//i.test(String(mimeHint || '')) && s.length > 64) {
        ext = extOfMime(mimeHint) || 'png';
        buf = Buffer.from(s, 'base64');
      } else return { error: '地址不合法' };
      if (!buf || !buf.length) return { error: '图片是空的' };
      if (buf.length > 60 * 1024 * 1024) return { error: '图片超过 60MB，不存本地' };
      const name = 'i' + Date.now().toString(36) + '-' + crypto.randomBytes(3).toString('hex') + '.' + ext;
      const mediaDir = mediaMgr.getMediaDir();
      fs.mkdirSync(mediaDir, { recursive: true });
      fs.writeFileSync(path.join(mediaDir, name), buf);
      let dim = { width: 0, height: 0 };
      try { const ni = nativeImage.createFromBuffer(buf); dim = ni.getSize() || dim; } catch (e) { void e; }
      return {
        src: 'acmedia://media/' + name,
        size: buf.length,
        type: 'image/' + (ext === 'jpg' ? 'jpeg' : ext),
        w: dim.width || 0,
        h: dim.height || 0
      };
    } catch (err) {
      return { error: String((err && err.message) || err) };
    }
  });

  guards.handleMain('desktop:openExternal', async (event, url) => {
    if (!/^https?:\/\//i.test(String(url))) return false;
    await shell.openExternal(url);
    return true;
  });

  guards.handleMain('desktop:envInfo', () => {
    const mediaDir = mediaMgr.getMediaDir();
    const mediaDefault = mediaMgr.getMediaDirDefault();
    let files = 0, bytes = 0;
    try {
      for (const f of fs.readdirSync(mediaDir)) {
        try { bytes += fs.statSync(path.join(mediaDir, f)).size; files++; } catch (e) { void e; }
      }
    } catch (e) { void e; }
    return {
      name: config.APP_NAME,
      version: app.getVersion(),
      internalName: app.getName(),
      icon: config.APP_ICON ? config.APP_ICON.getSize().width + '×' + config.APP_ICON.getSize().height : '没挂上',
      userData: app.getPath('userData'),
      projectsDir: projectsStore ? projectsStore.projectsDir : '',
      media: mediaDir,
      downloads: app.getPath('downloads'),
      mediaDefault,
      mediaCustom: mediaDir !== mediaDefault,
      mediaAnchor: mediaMgr.getAnchorError() || '',
      mediaAnchorFile: mediaMgr.getStoreConf(),
      files,
      bytes,
      wins: BrowserWindow.getAllWindows().length,
      mains: getMainWindows().length,
      bootAt: config.BOOT_AT,
      srcAt: config.srcNewestMs(),
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node
    };
  });

  guards.handleMain('desktop:saveToDownloads', (event, name, text) => {
    try {
      const at = fileInDownloads(downloadsDir(), name, '现场.json');
      fs.writeFileSync(at.file, String(text == null ? '' : text), 'utf8');
      return { ok: true, path: at.file, dir: at.dir };
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err) };
    }
  });

  guards.handleMain('desktop:pickDir', async (event, title) => {
    try {
      const win = BrowserWindow.fromWebContents(event.sender);
      const r = await dialog.showOpenDialog(win, {
        title: String(title || '选一个文件夹'),
        defaultPath: downloadsDir(),
        properties: ['openDirectory', 'createDirectory']
      });
      if (r.canceled || !r.filePaths.length) return { canceled: true };
      return { dir: r.filePaths[0] };
    } catch (err) {
      return { canceled: true, error: String((err && err.message) || err) };
    }
  });

  guards.handleMain('desktop:saveMediaToDownloads', async (event, name, src, dir) => {
    try {
      const buf = await nodeMediaBytes(src);
      if (!buf.length) return { ok: false, error: '内容为空' };
      const at = fileInDownloads(String(dir || '') || downloadsDir(), name, '素材.png');
      fs.writeFileSync(at.file, buf);
      return { ok: true, path: at.file, dir: at.dir, size: buf.length };
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err) };
    }
  });

  guards.handleMain('desktop:bootTiming', (e, r) => {
    try { config.logBoot(r); } catch (err) { void err; }
    return 1;
  });

  guards.onMain('desktop:bootMark', (e, s) => {
    if (config.IS_DEV) config.boot('  · ' + s);
  });

  return { fetchBytes, nodeMediaBytes };
}

module.exports = { registerNetAndFilesIpc };
