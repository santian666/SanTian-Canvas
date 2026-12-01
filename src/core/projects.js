(function (AC) {
  'use strict';

  /* ------------------------------------------------------------------
     项目清单：一份「我的项目」首页背后的账本。
     支持主进程原子文件存储（desktop.storeReadSync / storeWrite / storeRemove），
     并在首次读不到新库时自动从旧 localStorage 兼容迁移；无桌面桥时回退 localStorage。
     ------------------------------------------------------------------ */

  var LEGACY = 'ac.canvas.v1';

  var store = null, storeKey = '';

  function fileBridge() {
    if (AC.forceWeb) return null;
    var d = AC.desktopApi && AC.desktopApi();
    return (d && d.storeReadSync && d.storeWrite) ? d : null;
  }

  function curKey() { return AC.Projects.key + '.current'; }

  function readRaw(key) {
    var fb = fileBridge();
    if (fb) {
      try {
        var r = fb.storeReadSync(key);
        if (r && r.ok && r.value != null) return r.value;
        if (r && r.corrupt && r.raw != null) return r.raw;
      } catch (e) { void e; }
      // 兼容迁移：新文件库还没有时从旧 localStorage 读取并异步搬过去
      try {
        var ls = localStorage.getItem(key);
        if (ls != null) {
          Promise.resolve(fb.storeWrite(key, ls)).catch(function () {});
          return ls;
        }
      } catch (e2) { void e2; }
      return null;
    }
    try { return localStorage.getItem(key); } catch (e) { return null; }
  }

  function read() {
    if (store && storeKey === AC.Projects.key) return store;
    var raw = readRaw(AC.Projects.key);
    var o = null;
    if (raw != null) {
      try { o = JSON.parse(raw); } catch (e) { o = null; }
    }
    if (!o || !Array.isArray(o.items)) {
      if (raw != null) { try { localStorage.setItem(AC.Projects.key + '.corrupt', raw); } catch (e2) {} }
      o = { items: [] };
    }
    o.items = o.items.filter(function (x) {
      return x && x.id && (x.kind === 'proj' || x.kind === 'dir');
    });
    store = o; storeKey = AC.Projects.key;
    return store;
  }

  var lastFailMsg = '', lastFailAt = 0;
  function failSave(why) {
    AC.Projects.lastSaveError = why;
    var t = Date.now();
    if (why !== lastFailMsg || t - lastFailAt > 8000) {
      lastFailMsg = why; lastFailAt = t;
      try {
        if (window.app && window.app.ui && window.app.ui.toast) {
          window.app.ui.toast('项目清单没存上：' + why + '（改名、整理可能白做，先用「导出工程」备份）', 1);
        }
      } catch (e) { void e; }
    }
    return false;
  }

  function save() {
    var json;
    try { json = JSON.stringify(store); }
    catch (e) { return failSave('清单拼不成文字：' + String((e && e.message) || e)); }
    var fb = fileBridge();
    if (fb) {
      Promise.resolve(fb.storeWrite(AC.Projects.key, json)).then(function (r) {
        if (r && r.ok) { AC.Projects.lastSaveError = ''; return; }
        failSave((r && r.error) || '写入清单文件失败');
      }, function (err) {
        failSave(String((err && err.message) || err));
      });
      try { localStorage.setItem(AC.Projects.key, json); } catch (e) { void e; }
      return true;
    }
    try { localStorage.setItem(AC.Projects.key, json); AC.Projects.lastSaveError = ''; return true; }
    catch (e) { return failSave(((e && e.name) || '出错') + '：' + String((e && e.message) || e)); }
  }

  function now() { return Date.now(); }

  function mkId(kind) { return (kind === 'dir' ? 'd' : 'p') + now().toString(36) + Math.random().toString(36).slice(2, 6); }

  function mk(kind, name, parent, key) {
    return { id: mkId(kind), kind: kind, name: name, parent: parent || null,
      key: key || null, cover: '', n: 0, ctime: now(), mtime: now() };
  }

  function add(rec) { read().items.push(rec); save(); return rec; }

  function migrateLegacy() {
    var raw = null;
    try { raw = JSON.parse(readRaw(LEGACY) || 'null'); } catch (e) { return false; }
    if (!raw || !Array.isArray(raw.nodes) || !raw.nodes.length) return false;
    var cover = '', n = 0;
    for (var i = 0; i < raw.nodes.length; i++) {
      var q = raw.nodes[i];
      if (q && (q.type === 'image' || q.type === 'video') && q.src) { n++; if (!cover) cover = String(q.src); }
    }
    var rec = mk('proj', String(raw.title || '我的画布').slice(0, 60) || '我的画布', null, LEGACY);
    rec.cover = AC.Media.isRef(cover) ? cover : '';
    rec.n = n;
    read().done = 1;
    add(rec);
    try { localStorage.setItem(curKey(), rec.id); } catch (e) { void e; }
    return true;
  }

  AC.Projects = {
    key: 'ac.projects.v1',

    ensure: function () {
      var s = read();
      var moved = (!s.done && !s.items.length) ? migrateLegacy() : false;
      if (!moved && !AC.Projects.current()) {
        var ps = s.items.filter(function (x) { return x.kind === 'proj'; });
        if (ps.length) {
          ps.sort(function (a, b) { return (b.mtime || 0) - (a.mtime || 0); });
          AC.Projects.setCurrent(ps[0].id);
        }
      }
      return moved;
    },

    list: function () { return read().items; },

    save: save,

    byId: function (id) {
      if (!id) return null;
      var a = read().items;
      for (var i = 0; i < a.length; i++) if (a[i].id === id) return a[i];
      return null;
    },

    children: function (parent) {
      var dirs = [], projs = [];
      read().items.forEach(function (x) {
        if ((x.parent || null) !== (parent || null)) return;
        (x.kind === 'dir' ? dirs : projs).push(x);
      });
      dirs.sort(function (a, b) { return a.name.localeCompare(b.name, 'zh'); });
      projs.sort(function (a, b) { return (b.mtime || 0) - (a.mtime || 0); });
      return dirs.concat(projs);
    },

    folders: function () {
      return read().items.filter(function (x) { return x.kind === 'dir'; })
        .sort(function (a, b) { return a.name.localeCompare(b.name, 'zh'); });
    },

    docKey: function (rec) { return rec && rec.key ? rec.key : 'ac.canvas.p.' + rec.id; },

    readDocRaw: function (docKey) { return readRaw(docKey); },

    createProject: function (name, parent) {
      return add(mk('proj', String(name || '未命名项目').slice(0, 60), parent || null));
    },

    createFolder: function (parent) {
      var s = read(), i = 1, name = '新建文件夹';
      var taken = {};
      s.items.forEach(function (x) { if ((x.parent || null) === (parent || null)) taken[String(x.name)] = 1; });
      while (taken[name]) { i++; name = '新建文件夹 (' + i + ')'; }
      return add(mk('dir', name, parent || null));
    },

    rename: function (id, name) {
      var r = AC.Projects.byId(id);
      if (!r) return null;
      r.name = String(name || r.name).slice(0, 60);
      save();
      return r;
    },

    move: function (ids, parent) {
      var p = parent || null;
      ids.forEach(function (id) {
        var r = AC.Projects.byId(id);
        if (!r || r.id === p) return;
        if (r.kind === 'dir' && AC.Projects.isDescendant(p, r.id)) return;
        r.parent = p;
      });
      save();
    },

    isDescendant: function (id, ancestorId) {
      var cur = id, guard = 0;
      while (cur && guard++ < 50) {
        if (cur === ancestorId) return true;
        var r = AC.Projects.byId(cur);
        cur = r ? r.parent : null;
      }
      return false;
    },

    remove: function (ids) {
      var s = read();
      var fb = fileBridge();
      ids.forEach(function (id) {
        var r = AC.Projects.byId(id);
        if (!r) return;
        if (r.kind === 'dir') {
          s.items.forEach(function (x) { if (x.parent === id) x.parent = r.parent || null; });
        } else if (r.key !== LEGACY) {
          var dk = AC.Projects.docKey(r);
          try { localStorage.removeItem(dk); } catch (e) { void e; }
          if (fb && fb.storeRemove) Promise.resolve(fb.storeRemove(dk)).catch(function () {});
        }
        var k = s.items.indexOf(r);
        if (k >= 0) s.items.splice(k, 1);
      });
      var cid = AC.Projects.currentId();
      if (cid && !AC.Projects.byId(cid)) {
        try { localStorage.removeItem(curKey()); } catch (e) { void e; }
      }
      save();
    },

    currentId: function () {
      try { return localStorage.getItem(curKey()); } catch (e) { return null; }
    },

    current: function () { return AC.Projects.byId(AC.Projects.currentId()); },

    setCurrent: function (id) {
      try { localStorage.setItem(curKey(), id || ""); } catch (e) { void e; }
    },

    touchCurrent: function (doc, docKey) {
      var r = AC.Projects.current();
      if (!r || r.kind !== 'proj' || AC.Projects.docKey(r) !== docKey) return null;
      var img = '', any = '', n = 0;
      for (var i = 0; i < doc.nodes.length; i++) {
        var q = doc.nodes[i];
        if ((q.type === 'image' || q.type === 'video') && q.src && AC.Media.isRef(q.src)) {
          n++;
          if (!any) any = q.src;
          if (!img && q.type === 'image') img = q.src;
        }
      }
      r.mtime = now();
      r.n = n;
      r.cover = img || any;
      if (doc.title) r.name = String(doc.title).slice(0, 60);
      save();
      return r;
    }
  };
})(window.AC = window.AC || {});
