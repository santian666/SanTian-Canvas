'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function createProjectsStore(baseDir) {
  const projectsDir = path.join(path.resolve(baseDir), 'projects');

  function keyToFile(key) {
    const k = String(key || '').trim();
    if (!k) throw new Error('Invalid empty store key');
    if (k === 'ac.projects.v1') return path.join(projectsDir, 'manifest.json');
    if (k === 'ac.projects.v1.current') return path.join(projectsDir, 'current.txt');
    const slug = k.replace(/[^A-Za-z0-9._-]/g, '_').replace(/\.+/g, '.').slice(0, 48) || 'item';
    const hash = crypto.createHash('sha256').update(k).digest('hex').slice(0, 8);
    return path.join(projectsDir, `doc_${slug}_${hash}.json`);
  }

  function readSync(key) {
    const file = keyToFile(key);
    const bak = file + '.bak';
    let raw = null;
    try {
      raw = fs.readFileSync(file, 'utf8');
    } catch (e) {
      if (!e || e.code !== 'ENOENT') {
        return { ok: false, error: String(e.message || e) };
      }
    }

    if (raw != null) {
      if (file.endsWith('.txt')) return { ok: true, value: raw, fromBak: false };
      try {
        JSON.parse(raw);
        return { ok: true, value: raw, fromBak: false };
      } catch (parseErr) {
        // Primary file corrupt — try .bak recovery
        try {
          const bakRaw = fs.readFileSync(bak, 'utf8');
          JSON.parse(bakRaw);
          return { ok: true, value: bakRaw, fromBak: true };
        } catch (bakErr) {
          return { ok: false, corrupt: true, raw };
        }
      }
    }

    // Primary missing — check .bak just in case crash happened between backup and rename
    try {
      const bakRaw = fs.readFileSync(bak, 'utf8');
      if (file.endsWith('.txt')) return { ok: true, value: bakRaw, fromBak: true };
      JSON.parse(bakRaw);
      return { ok: true, value: bakRaw, fromBak: true };
    } catch (e) {
      return { ok: true, value: null, fromBak: false };
    }
  }

  function writeAtomicSync(key, text) {
    const file = keyToFile(key);
    const bak = file + '.bak';
    const tmp = `${file}.tmp.${process.pid}.${Date.now()}.${crypto.randomBytes(3).toString('hex')}`;
    const payload = String(text == null ? '' : text);
    fs.mkdirSync(projectsDir, { recursive: true });
    fs.writeFileSync(tmp, payload, 'utf8');
    try {
      if (fs.existsSync(file)) {
        try { fs.copyFileSync(file, bak); } catch (e) { void e; }
      }
      fs.renameSync(tmp, file);
    } catch (err) {
      try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch (e2) { void e2; }
      throw err;
    }
    return { ok: true, file };
  }

  async function writeAtomic(key, text) {
    const file = keyToFile(key);
    const bak = file + '.bak';
    const tmp = `${file}.tmp.${process.pid}.${Date.now()}.${crypto.randomBytes(3).toString('hex')}`;
    const payload = String(text == null ? '' : text);
    await fs.promises.mkdir(projectsDir, { recursive: true });
    await fs.promises.writeFile(tmp, payload, 'utf8');
    try {
      try {
        await fs.promises.access(file);
        await fs.promises.copyFile(file, bak).catch(() => {});
      } catch (e) { void e; }
      await fs.promises.rename(tmp, file);
    } catch (err) {
      try { await fs.promises.unlink(tmp); } catch (e2) { void e2; }
      throw err;
    }
    return { ok: true, file };
  }

  function remove(key) {
    const file = keyToFile(key);
    const bak = file + '.bak';
    let removed = 0;
    for (const target of [file, bak]) {
      try {
        if (fs.existsSync(target)) {
          fs.unlinkSync(target);
          removed++;
        }
      } catch (e) { void e; }
    }
    return { ok: true, removed };
  }

  function listKeys() {
    let entries = [];
    try { entries = fs.readdirSync(projectsDir, { withFileTypes: true }); } catch (e) { return []; }
    const out = [];
    for (const en of entries) {
      if (!en.isFile() || en.name.endsWith('.bak') || /\.tmp\./.test(en.name)) continue;
      const full = path.join(projectsDir, en.name);
      try {
        const st = fs.statSync(full);
        out.push({ name: en.name, size: st.size, mtimeMs: st.mtimeMs });
      } catch (e) { void e; }
    }
    return out;
  }

  return {
    projectsDir,
    keyToFile,
    readSync,
    writeAtomicSync,
    writeAtomic,
    remove,
    listKeys
  };
}

function registerProjectsStoreIpc(guards, store) {
  guards.onMain('desktop:storeReadSync', (event, key) => {
    try {
      event.returnValue = store.readSync(key);
    } catch (err) {
      event.returnValue = { ok: false, error: String((err && err.message) || err) };
    }
  });

  guards.onMain('desktop:storeWriteSync', (event, key, text) => {
    try {
      event.returnValue = store.writeAtomicSync(key, text);
    } catch (err) {
      event.returnValue = { ok: false, error: String((err && err.message) || err) };
    }
  });

  guards.handleMain('desktop:storeWrite', async (event, key, text) => {
    try {
      return await store.writeAtomic(key, text);
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err) };
    }
  });

  guards.handleMain('desktop:storeRemove', async (event, key) => {
    try {
      return store.remove(key);
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err) };
    }
  });

  guards.handleMain('desktop:storeListKeys', () => store.listKeys());
}

module.exports = {
  createProjectsStore,
  registerProjectsStoreIpc
};
