(function (AC) {
  'use strict';

  /* ------------------------------------------------------------------
     项目清单：一份「我的项目」首页背后的账本。

     三条硬规矩（都是踩过坑留下的）：
       1. 每个项目一份独立文档键。老工程（ac.canvas.v1）第一次启动时原样搬成
          第一个项目 —— 键不改，内容一个字都不动，用户点开还是他那 5 个节点。
       2. 图片/视频字节仍在公共媒体库里。删项目只删文档键，绝不删字节：
          撤销、别的项目引用着同一张图，都指着它在。
       3. 卡片封面只存引用（med://… / acmedia://…），首页渲染时拿小图档，
          不许为了画一张卡去解码原图。
     ------------------------------------------------------------------ */

  var LEGACY = 'ac.canvas.v1';

  var store = null, storeKey = '';

  function curKey() { return AC.Projects.key + '.current'; }

  function read() {
    if (store && storeKey === AC.Projects.key) return store;
    var raw = null;
    try { raw = localStorage.getItem(AC.Projects.key); } catch (e) { raw = null; }
    var o = null;
    if (raw != null) {
      try { o = JSON.parse(raw); } catch (e) { o = null; }
    }
    if (!o || !Array.isArray(o.items)) {
      /* 清单文件损坏：把原文另存为 .corrupt 再退回空清单，绝不静默清空用户的所有项目（修 B3）。
         原清单字节已留底，手动修好 .corrupt 即可恢复。 */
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
    /* 清单写不进去 = 新建/改名/移动这些整理动作白做，重启后「最近工程」还会认错（审计 B13）。
       这是"点了但事情没发生"，该喊一声；同一条 8 秒内只响一次。 */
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

  /** 第一个项目从哪来：老工程有内容就原样搬（键都不换），否则什么都不建，首页只有「新建项目」 */
  function migrateLegacy() {
    var raw = null;
    try { raw = JSON.parse(localStorage.getItem(LEGACY) || 'null'); } catch (e) { return false; }
    if (!raw || !Array.isArray(raw.nodes) || !raw.nodes.length) return false;
    var cover = '', n = 0;
    for (var i = 0; i < raw.nodes.length; i++) {
      var q = raw.nodes[i];
      if (q && (q.type === 'image' || q.type === 'video') && q.src) { n++; if (!cover) cover = String(q.src); }
    }
    var rec = mk('proj', String(raw.title || '我的画布').slice(0, 60) || '我的画布', null, LEGACY);
    rec.cover = AC.Media.isRef(cover) ? cover : '';
    rec.n = n;
    read().done = 1;         // 搬过一次就到此为止：删了这条也不能让它从老键里长回来
    add(rec);
    try { localStorage.setItem(curKey(), rec.id); } catch (e) { void e; }
    return true;
  }

  AC.Projects = {
    /** 自测跑在独立清单键上（跟 AC.Accounts.key 一个套路）：绝不读写用户真实的项目列表 */
    key: 'ac.projects.v1',

    /** 启动第一件事：把老工程认下来（只认一次），并保证"当前项目"真的指着一条 */
    ensure: function () {
      var s = read();
      var moved = (!s.done && !s.items.length) ? migrateLegacy() : false;
      /* 当前指针丢了（清单被外部清过、键换过名）：认最近编辑的那一条。
         少了这一道，启动会悄悄落到一张空白草稿上，之后一次自动保存就把用户那份覆盖掉了 —— 真丢过东西 */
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

    /** 改过条目（比如自测/截图脚手架调时间）之后交代一声 */
    save: save,

    byId: function (id) {
      if (!id) return null;
      var a = read().items;
      for (var i = 0; i < a.length; i++) if (a[i].id === id) return a[i];
      return null;
    },

    /** 首页那一屏：文件夹在前，项目按「最近编辑」倒排 */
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

    createProject: function (name, parent) {
      return add(mk('proj', String(name || '未命名项目').slice(0, 60), parent || null));
    },

    /** 「新建文件夹」按参考图那样自动叠号：新建文件夹 / 新建文件夹 (2) / (3) */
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
        /* 文件夹不能装进自己或自己的子孙里，否则那一支再也出不来 */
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

    /** 删项目 = 删清单条目 + 删那一份文档；字节一律留着（撤销和别的工程还要用） */
    remove: function (ids) {
      var s = read();
      ids.forEach(function (id) {
        var r = AC.Projects.byId(id);
        if (!r) return;
        if (r.kind === 'dir') {
          /* 文件夹删了，里头那些不能跟着蒸发：一律搬回外层 */
          s.items.forEach(function (x) { if (x.parent === id) x.parent = r.parent || null; });
        } else if (r.key !== LEGACY) {
          try { localStorage.removeItem(AC.Projects.docKey(r)); } catch (e) { void e; }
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

    /** 自动保存落盘之后顺手交代：这份文档属于哪个项目，就更新那个项目的「编辑于」和封面 */
    touchCurrent: function (doc, docKey) {
      var r = AC.Projects.current();
      if (!r || r.kind !== 'proj' || AC.Projects.docKey(r) !== docKey) return null;
      var img = '', any = '', n = 0;
      for (var i = 0; i < doc.nodes.length; i++) {
        var q = doc.nodes[i];
        if ((q.type === 'image' || q.type === 'video') && q.src && AC.Media.isRef(q.src)) {
          n++;
          if (!any) any = q.src;
          if (!img && q.type === 'image') img = q.src;   // 封面优先拿图，视频首帧太暗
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
