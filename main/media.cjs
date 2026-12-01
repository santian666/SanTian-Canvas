'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const STORE_MAX = 200 * 1024 * 1024;
const MIME_OF = {
  mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mkv: 'video/x-matroska',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif'
};
const EXT_OF = {};
Object.keys(MIME_OF).forEach((e) => { if (!EXT_OF[MIME_OF[e]]) EXT_OF[MIME_OF[e]] = e; });
function extOfMime(mime) { return EXT_OF[String(mime || '').toLowerCase()] || ''; }

function stemOf(ref) {
  const raw = String(ref || '').replace(/^med:\/\//i, '');
  const i = raw.lastIndexOf('.');
  return (i > 0 ? raw.slice(0, i) : raw).replace(/[^A-Za-z0-9._-]/g, '').slice(0, 80);
}

function extOfRef(ref) {
  const raw = String(ref || '').replace(/^med:\/\//i, '');
  const m = /\.([A-Za-z0-9]+)$/.exec(raw);
  return m ? m[1].toLowerCase() : '';
}

function extOfDataUrl(s) {
  const m = /^data:[a-z0-9.+-]+\/([a-z0-9.+-]+)/i.exec(String(s || ''));
  let e = m ? m[1].toLowerCase() : '';
  if (e === 'jpeg') e = 'jpg';
  return MIME_OF[e] ? e : '';
}

function origName(ref) {
  const stem = stemOf(ref), ext = extOfRef(ref);
  return (stem && MIME_OF[ext]) ? 'r-' + stem + '.' + ext : null;
}

function thumbName(ref, dataUrl) {
  const stem = stemOf(ref), ext = extOfDataUrl(dataUrl);
  return (stem && ext) ? 'r-' + stem + '.t.' + ext : null;
}

function thumbNames(ref) {
  const stem = stemOf(ref);
  return stem ? ['png', 'jpg', 'webp'].map((e) => 'r-' + stem + '.t.' + e) : [];
}

function localOnlyCors(request) {
  let o = '';
  try { o = String((request.headers && request.headers.get('origin')) || ''); } catch (e) { void e; }
  if (o && !/^(null|file:|acmedia:)/i.test(o)) return {};
  return { 'Access-Control-Allow-Origin': '*' };
}

/**
 * Pure media stem extractor for disk filename (`r-<stem>.<ext>` or `r-<stem>.t.<ext>`).
 * Returns null for non-media/system files so unrelated files are never flagged as orphans.
 */
function mediaStemFromDiskName(filename) {
  const m = /^r-(.+?)(?:\.t)?\.(mp4|webm|mov|m4v|mkv|png|jpe?g|webp|gif|avif)$/i.exec(String(filename || ''));
  return m ? m[1] : null;
}

/**
 * Scan mediaDir for orphan `r-*` media files not referenced by any active `med://` ref.
 */
function scanOrphansInDir(mediaDir, activeRefs, minAgeDays) {
  const activeStems = new Set();
  for (const ref of (activeRefs || [])) {
    const s = stemOf(ref);
    if (s) activeStems.add(s);
  }
  const cutoffMs = (Number(minAgeDays) || 0) > 0
    ? Date.now() - Number(minAgeDays) * 86400000
    : Infinity;

  let entries = [];
  try { entries = fs.readdirSync(mediaDir, { withFileTypes: true }); } catch (e) {
    return { totalFiles: 0, totalBytes: 0, orphanCount: 0, orphanBytes: 0, files: [] };
  }

  let totalFiles = 0;
  let totalBytes = 0;
  let orphanBytes = 0;
  const files = [];

  for (const en of entries) {
    if (!en.isFile()) continue;
    const full = path.join(mediaDir, en.name);
    let st;
    try { st = fs.statSync(full); } catch (e) { continue; }
    totalFiles++;
    totalBytes += st.size;

    const stem = mediaStemFromDiskName(en.name);
    if (!stem) continue;
    if (activeStems.has(stem)) continue;
    if (st.mtimeMs > cutoffMs) continue;

    orphanBytes += st.size;
    files.push({ name: en.name, size: st.size, mtimeMs: st.mtimeMs });
  }

  files.sort((a, b) => b.size - a.size);
  return { totalFiles, totalBytes, orphanCount: files.length, orphanBytes, files };
}

/**
 * Safely delete/trash specified orphan filenames inside mediaDir.
 * Rejects path traversal and non-r- filenames.
 */
async function pruneOrphansInDir(mediaDir, filenames, trashFn) {
  const resolvedDir = path.resolve(mediaDir);
  let removed = 0;
  let freedBytes = 0;
  const errors = [];

  for (const rawName of (filenames || [])) {
    const name = String(rawName || '');
    if (!name || name !== path.basename(name) || name.includes('..') || !mediaStemFromDiskName(name)) {
      errors.push({ name, error: '非法文件名' });
      continue;
    }
    const target = path.resolve(resolvedDir, name);
    if (path.dirname(target) !== resolvedDir) {
      errors.push({ name, error: '路径越界' });
      continue;
    }
    let size = 0;
    try { size = fs.statSync(target).size; } catch (e) { continue; }

    try {
      if (typeof trashFn === 'function') {
        try {
          await trashFn(target);
        } catch (trashErr) {
          fs.unlinkSync(target);
        }
      } else {
        fs.unlinkSync(target);
      }
      removed++;
      freedBytes += size;
    } catch (err) {
      errors.push({ name, error: String((err && err.message) || err) });
    }
  }

  return { removed, freedBytes, errors };
}

function createMediaManager({ app, net, shell, config }) {
  const MEDIA_DIR_DEFAULT = path.join(app.getPath('userData'), 'media');
  const STORE_CONF = path.join(app.getPath('userData'), 'ac-storage.json');
  let MEDIA_DIR = MEDIA_DIR_DEFAULT;
  let mediaAnchorError = '';

  function readMediaDir() {
    let raw = null;
    try { raw = fs.readFileSync(STORE_CONF, 'utf8'); } catch (e) { return; }
    let v = null;
    try {
      v = JSON.parse(raw).mediaDir;
    } catch (e) {
      try { fs.writeFileSync(STORE_CONF + '.corrupt', raw); } catch (e2) { void e2; }
      mediaAnchorError = '素材目录锚点解析不了（原件已留到 ' + path.basename(STORE_CONF) + '.corrupt）：' + String((e && e.message) || e);
      config.boot('MEDIA-ANCHOR ' + mediaAnchorError);
      return;
    }
    if (typeof v === 'string' && path.isAbsolute(v) && v.length > 3) MEDIA_DIR = v;
    else {
      mediaAnchorError = '素材目录锚点里的 mediaDir 不像绝对路径：' + String(v).slice(0, 80);
      config.boot('MEDIA-ANCHOR ' + mediaAnchorError);
    }
  }

  function writeMediaDir(dir) {
    if (!dir || dir === MEDIA_DIR_DEFAULT) {
      try { fs.unlinkSync(STORE_CONF); } catch (e) { if (fs.existsSync(STORE_CONF)) throw e; }
      mediaAnchorError = '';
      return;
    }
    const tmp = STORE_CONF + '.tmp';
    fs.mkdirSync(path.dirname(STORE_CONF), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify({ mediaDir: dir }));
    fs.renameSync(tmp, STORE_CONF);
    mediaAnchorError = '';
  }

  function localMediaFile(src) {
    const name = path.basename(new URL(src).pathname);
    if (!/^[\w.-]+\.(mp4|webm|mov|m4v|mkv|png|jpe?g|webp|gif|avif)$/i.test(name)) return null;
    return path.join(MEDIA_DIR, name);
  }

  function serveMedia(request) {
    const name = path.basename(new URL(request.url).pathname);
    if (!/^[\w.-]+\.(mp4|webm|mov|m4v|mkv|png|jpe?g|webp|gif|avif)$/i.test(name)) {
      return new Response('forbidden', { status: 403 });
    }
    const mime = MIME_OF[path.extname(name).slice(1).toLowerCase()] || 'application/octet-stream';
    const cors = localOnlyCors(request);
    const file = path.join(MEDIA_DIR, name);
    let size;
    try { size = fs.statSync(file).size; } catch (e) { return new Response('not found', { status: 404 }); }
    const rg = /bytes=(\d*)-(\d*)/.exec(request.headers.get('range') || '');
    if (rg) {
      const start = rg[1] ? parseInt(rg[1], 10) : 0;
      const end = rg[2] ? parseInt(rg[2], 10) : size - 1;
      if (start >= size || end >= size || end < start) {
        return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + size, ...cors } });
      }
      const buf = Buffer.alloc(end - start + 1);
      const fd = fs.openSync(file, 'r');
      try { fs.readSync(fd, buf, 0, buf.length, start); } finally { fs.closeSync(fd); }
      return new Response(buf, {
        status: 206,
        headers: {
          'Content-Length': String(buf.length),
          'Content-Range': 'bytes ' + start + '-' + end + '/' + size,
          'Accept-Ranges': 'bytes',
          'Content-Type': mime,
          ...cors
        }
      });
    }
    return net.fetch(pathToFileURL(file).toString()).then((res) => {
      const h = new Headers(res.headers);
      if (cors['Access-Control-Allow-Origin']) h.set('Access-Control-Allow-Origin', cors['Access-Control-Allow-Origin']);
      else h.delete('Access-Control-Allow-Origin');
      h.set('Content-Type', mime);
      return new Response(res.body, { status: res.status, headers: h });
    });
  }

  function registerMediaIpc(guards) {
    guards.handleMain('desktop:mediaPut', async (event, kind, ref, dataUrl) => {
      try {
        const s = String(dataUrl || '');
        if (!/^data:[a-z0-9.+-]+\/[a-z0-9.+-]+;base64,/i.test(s)) return { error: '不是 base64 数据' };
        const name = kind === 'thumb' ? thumbName(ref, s) : origName(ref);
        if (!name) return { error: '这种格式（' + (extOfRef(ref) || extOfDataUrl(s) || '未知') + '）没法落盘' };
        const buf = Buffer.from(s.slice(s.indexOf(',') + 1), 'base64');
        if (!buf.length) return { error: '内容是空的' };
        if (buf.length > STORE_MAX) return { error: '超过 200MB，不落盘' };
        await fs.promises.mkdir(MEDIA_DIR, { recursive: true });
        const file = path.join(MEDIA_DIR, name), tmp = file + '.tmp';
        await fs.promises.writeFile(tmp, buf);
        await fs.promises.rename(tmp, file);
        return { src: 'acmedia://media/' + name, size: buf.length, file };
      } catch (err) {
        return { error: String((err && err.message) || err) };
      }
    });

    guards.handleMain('desktop:mediaRead', async (event, kind, ref) => {
      const list = kind === 'thumb' ? thumbNames(ref) : [origName(ref)];
      let why = '';
      for (const name of list) {
        if (!name) continue;
        try {
          if (fs.statSync(path.join(MEDIA_DIR, name)).size > 0) return { src: 'acmedia://media/' + name };
          why = '那个文件是空的（0 字节）';
        } catch (err) {
          if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) continue;
          why = '读不了：' + ((err && err.code) || err);
        }
      }
      return { src: null, error: why };
    });

    guards.handleMain('desktop:mediaRemove', async (event, ref) => {
      const list = [origName(ref)].concat(thumbNames(ref));
      let gone = 0;
      for (const name of list) {
        if (!name) continue;
        try { fs.unlinkSync(path.join(MEDIA_DIR, name)); gone++; } catch (err) { void err; }
      }
      return { removed: gone };
    });

    guards.handleMain('desktop:mediaScanOrphans', async (event, activeRefs, minAgeDays) => {
      return scanOrphansInDir(MEDIA_DIR, activeRefs, minAgeDays);
    });

    guards.handleMain('desktop:mediaPruneOrphans', async (event, filenames) => {
      return pruneOrphansInDir(MEDIA_DIR, filenames, (p) => shell.trashItem(p));
    });

    guards.handleMain('desktop:setMediaDir', async (event, dir) => {
      try {
        const from = MEDIA_DIR;
        const want = String(dir || '').trim();
        const to = want ? path.resolve(want) : MEDIA_DIR_DEFAULT;
        if (to.toLowerCase() === from.toLowerCase()) return { error: '这已经是现在存素材的文件夹了' };
        if (to.length < 4 || to === path.parse(to).root) return { error: '这个位置太靠上了，选一个具体的文件夹' };
        await fs.promises.mkdir(to, { recursive: true });
        const probe = path.join(to, '.ac-write-test');
        await fs.promises.writeFile(probe, '1');
        await fs.promises.unlink(probe);
        let names = [];
        try {
          names = (await fs.promises.readdir(from, { withFileTypes: true })).filter((e) => e.isFile()).map((e) => e.name);
        } catch (e) { void e; }
        let copied = 0, kept = 0;
        const bad = [];
        for (const name of names) {
          try {
            const src = path.join(from, name);
            const dst = path.join(to, name);
            const s = await fs.promises.stat(src);
            let have = -1;
            try { have = (await fs.promises.stat(dst)).size; } catch (e) { void e; }
            if (have === s.size) { kept++; continue; }
            await fs.promises.copyFile(src, dst);
            copied++;
          } catch (err) { bad.push(name + '：' + String((err && err.message) || err)); }
        }
        if (bad.length) return { error: '有 ' + bad.length + ' 个文件没能复制过去，先不换地方。第一个：' + bad[0] };
        writeMediaDir(to === MEDIA_DIR_DEFAULT ? '' : to);
        MEDIA_DIR = to;
        config.boot('setMediaDir ' + from + ' → ' + to + '（复制 ' + copied + ' 个，那边已有 ' + kept + ' 个）');
        return { ok: true, dir: to, from, copied, kept, custom: to !== MEDIA_DIR_DEFAULT };
      } catch (err) {
        return { error: String((err && err.message) || err) };
      }
    });

    guards.handleMain('desktop:openMediaDir', async () => {
      try { fs.mkdirSync(MEDIA_DIR, { recursive: true }); } catch (e) { void e; }
      const err = await shell.openPath(MEDIA_DIR);
      return err ? { ok: false, error: String(err) } : { ok: true };
    });
  }

  return {
    getMediaDir: () => MEDIA_DIR,
    getMediaDirDefault: () => MEDIA_DIR_DEFAULT,
    getStoreConf: () => STORE_CONF,
    getAnchorError: () => mediaAnchorError,
    readMediaDir,
    writeMediaDir,
    localMediaFile,
    serveMedia,
    registerMediaIpc
  };
}

module.exports = {
  MIME_OF,
  EXT_OF,
  extOfMime,
  stemOf,
  extOfRef,
  extOfDataUrl,
  origName,
  thumbName,
  thumbNames,
  mediaStemFromDiskName,
  scanOrphansInDir,
  pruneOrphansInDir,
  createMediaManager
};
