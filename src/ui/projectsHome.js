(function (AC) {
  'use strict';

  /* ------------------------------------------------------------------
     「我的项目」首页：打开软件看到的第一屏。
     尺寸全按参考截图量（屏幕 150% 缩放 → 除以 1.5 得 CSS px）：卡片 272×215、
     封面 248×140（16:9）、间距 16、内容块定宽 1424 居中、页底 #0a0a0a、卡片 #171717。
     点项目卡进画布，画布顶栏那颗「项目」回来。删除只删工程、绝不删素材字节 ——
     撤销和别的项目可能还指着同一份字节。
     ------------------------------------------------------------------ */

  var app = null, el = null, gridEl = null, crumbEl = null, queryEl = null, menuEl = null;
  var multiEl = null, delEl = null, footEl = null;
  var folder = null, multi = false, picked = {}, lastQuery = '', timer = 0, renaming = false;
  /* 一次最多画 120 张卡：封面要拿小图档，工程特别多时不许把首页变成解码现场 */
  var MAX_CARDS = 120;

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  var ICO = {
    search: '<circle cx="11" cy="11" r="6.4"/><path d="M20.2 20.2l-4.6-4.6"/>',
    mkdir: '<path d="M3.2 8.4V6.6A1.6 1.6 0 014.8 5h3.6l1.8 2.2h6.2A1.6 1.6 0 0118 6.8v1.6"/><path d="M3.2 8.4v9A1.6 1.6 0 004.8 19h7.4"/><path d="M17.6 14v6.4M14.4 17.2h6.4"/>',
    /* 空封面那颗 = **单张图片**的图标（跟画布上图片节点那颗同一形状：圆角方框 + 太阳 + 山）。
       以前是"两张叠起来的照片"，用户 2026-10-21 指着它说要换成图片图标。 */
    photo: '<rect x="4" y="5.5" width="16" height="13" rx="2.4"/><circle cx="9" cy="10.4" r="1.5"/><path d="M5.2 16.6l3.9-3.8 3.1 3 2.4-2.3 4.2 4"/>'
  };

  function svg(name, cls) {
    return '<svg class="' + (cls || '') + '" viewBox="0 0 24 24">' + ICO[name] + '</svg>';
  }

  function isOpen() { return !!(el && el.classList.contains('on')); }

  /* ---------------- 卡片 ---------------- */

  function coverHtml(rec) {
    var url = rec.cover ? AC.thumbUrl(rec.cover) : null;
    if (url) return '<img src="' + esc(url) + '" alt="">';
    return svg('photo', 'ph-ph');
  }

  /** 卡片下面那行小字：写**创建项目的时间**（用户 2026-10-21 点名：不要"编辑于 X 前"，要"创建项目的时间：2026-10-21"）。
      老记录里没有 ctime 的，退回它的 mtime（至少是个真实时间，不留空）。 */
  function createdDay(rec) {
    var ms = rec.ctime || rec.mtime || 0;
    if (!ms) return '创建项目的时间：未知';
    var d = new Date(ms);
    function p(n) { return (n < 10 ? '0' : '') + n; }
    return '创建项目的时间：' + d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  function cardHtml(rec) {
    var dir = rec.kind === 'dir';
    /* 名字 + 「创建项目的时间：YYYY-MM-DD」+ 多选圈：文件夹卡和项目卡一模一样，只有上面那块不同 */
    return '<div class="ph-card ' + (dir ? 'ph-dir' : 'ph-proj') + (multi && picked[rec.id] ? ' on' : '') +
      '" data-id="' + esc(rec.id) + '">' +
      (dir ? '<div class="ph-fd"><i class="fd-tab"></i><i class="fd-body"></i></div>'
           : '<div class="ph-cv">' + coverHtml(rec) + '</div>') +
      '<div class="ph-nm">' + esc(rec.name) + '</div>' +
      '<div class="ph-tm">' + esc(createdDay(rec)) + '</div>' +
      '<span class="ph-box"></span></div>';
  }

  function visibleList() {
    var q = lastQuery.trim().toLowerCase();
    var a = AC.Projects.children(folder);
    if (q) a = a.filter(function (x) { return String(x.name).toLowerCase().indexOf(q) >= 0; });
    return a;
  }

  function render(force) {
    if (!el || !isOpen()) return;
    /* 正在改名的时候别重画：小图档什么时候落地说不准，把人家输入到一半的框抹掉太缺德 */
    if (renaming && !force) return;
    var list = visibleList();
    var shown = list.slice(0, Math.min(list.length, MAX_CARDS));
    var sig = shown.map(function (x) {
      return x.id + '|' + x.name + '|' + x.kind + '|' + x.cover + '|' + x.mtime;
    }).join(';') + '#' + folder + '#' + lastQuery + '#' + (multi ? Object.keys(picked).join(',') : '') + '#' + list.length;
    if (!force && sig === render.sig) return;
    render.sig = sig;

    var html = '<div class="ph-card ph-new" data-new="1"><span class="ph-plus">+</span><span class="ph-newtx">新建项目</span></div>';
    for (var i = 0; i < shown.length; i++) html += cardHtml(shown[i]);
    gridEl.innerHTML = html;
    render.list = shown;

    var rec = folder ? AC.Projects.byId(folder) : null;
    crumbEl.innerHTML = '<span data-root="1">我的项目</span>' + (rec ? '<i>/</i><b>' + esc(rec.name) + '</b>' : '');
    var n = Object.keys(picked).length;
    el.classList.toggle('multi', multi);
    el.classList.toggle('haspick', multi && n > 0);
    multiEl.textContent = multi ? '取消多选' : '多选';
    delEl.textContent = '删除（' + n + '）';
    footEl.textContent = list.length > shown.length
      ? '还有 ' + (list.length - shown.length) + ' 项没显示，用搜索缩小范围'
      : (list.length ? '没有更多项目了' : (lastQuery ? '没有匹配的项目' : '还没有项目，点上面新建一个'));
  }

  function later() {
    if (timer) clearTimeout(timer);
    /* 必须 force：小图档落地时清单里的封面引用根本没变，按签名去重会永远补不上那张卡 */
    timer = setTimeout(function () { timer = 0; render(true); }, 140);
  }

  /* ---------------- 小菜单（重命名 / 移入文件夹 / 删除） ---------------- */

  function closeMenu() { if (menuEl) menuEl.style.display = 'none'; }

  function openMenu(x, y, items) {
    menuEl.innerHTML = items.map(function (it, i) {
      return it.sep ? '<div class="phm-sep"></div>'
        : '<button class="phm-i' + (it.danger ? ' danger' : '') + '" data-mi="' + i + '">' + esc(it.label) + '</button>';
    }).join('');
    menuEl.style.display = 'block';
    var w = menuEl.offsetWidth, h = menuEl.offsetHeight;
    menuEl.style.left = Math.min(x, window.innerWidth - w - 10) + 'px';
    menuEl.style.top = Math.min(y, window.innerHeight - h - 10) + 'px';
    menuEl.onclick = function (e) {
      var b = e.target.closest('[data-mi]');
      if (!b) return;
      var it = items[+b.getAttribute('data-mi')];
      closeMenu();
      if (it && it.action) it.action();
    };
  }

  /** 「移入文件夹」那一项：单选（右键）和多选（顶部按钮）共用一份，别再各写一遍 */
  function moveMenu(ids, x, y) {
    var items = [{ label: '根目录', action: function () { AC.Projects.move(ids, null); picked = {}; multi = false; render(true); } }];
    AC.Projects.folders().forEach(function (f) {
      if (ids.indexOf(f.id) >= 0 || AC.Projects.isDescendant(f.id, ids[0])) return;
      items.push({ label: f.name, action: function () { AC.Projects.move(ids, f.id); picked = {}; multi = false; render(true); } });
    });
    openMenu(x, y, items);
  }

  function cardMenu(rec, x, y) {
    openMenu(x, y, [
      { label: '重命名', action: function () { startRename(rec.id); } },
      { label: '移入文件夹', action: function () { moveMenu([rec.id], x, y); } },
      { sep: 1 },
      { label: '删除', danger: 1, action: function () { removeSome([rec.id]); } }
    ]);
  }

  function removeSome(ids) {
    var projs = ids.filter(function (id) {
      var r = AC.Projects.byId(id); return r && r.kind === 'proj';
    });
    var what = projs.length ? '个项目的画布内容' : '个文件夹';
    if (!confirm('删除 ' + ids.length + ' ' + what + '？图片、视频素材本身还留在素材库里。')) return;
    /* 正在编辑的那一份不能删完就算：文档键没了，先把画布交还给空白工程 */
    var cur = AC.Projects.currentId();
    AC.Projects.remove(ids);
    ids.forEach(function (id) { delete picked[id]; });
    /* 右键单删 = 本来不在多选里；多选里只勾了一项删完就退出，批量删完留着方便接着删 */
    if (ids.length < 2) multi = false;
    render(true);
    if (cur && ids.indexOf(cur) >= 0 && app && AC.Home.isOpen()) {
      app.doc.clearAll();
      app.doc.title = '未命名项目';
      app.storage.key = 'ac.canvas.scratch';
      app.storage.last = null;
      app.history.reset();
      app.selection.clear();
      app.cmd.fitView();
      app.renderer.invalidate();
      app.ui.refresh();
    }
  }

  function startRename(id) {
    var card = gridEl.querySelector('[data-id="' + id + '"]');
    if (!card) return;
    var nm = card.querySelector('.ph-nm');
    var rec = AC.Projects.byId(id);
    if (!nm || !rec) return;
    var inp = document.createElement('input');
    inp.className = 'ph-rename';
    inp.value = rec.name;
    inp.maxLength = 60;
    renaming = true;
    nm.innerHTML = '';
    nm.appendChild(inp);
    inp.focus();
    inp.select();
    function done(ok) {
      var v = inp.value.trim();
      renaming = false;
      if (ok && v) {
        AC.Projects.rename(id, v);
        /* 改的正是手上这一份：顶栏那个标题必须跟着走，否则下一次自动保存又拿 doc.title 把名字覆盖回去 */
        if (AC.Projects.currentId() === id && app) {
          app.doc.title = v;
          app.storage.autosave();
          app.ui.refresh();
        }
      }
      render(true);
    }
    inp.addEventListener('keydown', function (e) {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); done(true); }
      else if (e.key === 'Escape') { e.preventDefault(); done(false); }
    });
    inp.addEventListener('blur', function () { done(true); });
    inp.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
  }

  /* ---------------- 打开 / 返回 ---------------- */

  function open(rec) {
    if (rec.kind === 'dir') { folder = rec.id; multi = false; picked = {}; render(true); return; }
    AC.Home.hide();
    app.openProject(rec);
  }

  /* ---------------- 装配 ---------------- */

  function build() {
    el = document.createElement('div');
    el.id = 'projhome';
    el.innerHTML =
      '<div class="ph-head">' +
      '<div class="ph-crumb" id="phCrumb"></div>' +
      '<div class="ph-tools">' +
      '<span class="ph-pick" data-a="movein">移入文件夹</span>' +
      '<span class="ph-pick danger" data-a="delsel">删除</span>' +
      '<button class="ph-pill" data-a="multi">多选</button>' +
      '<button class="ph-pill ph-mkdir" data-a="mkdir">' + svg('mkdir', 'ph-ic') + '<span>新建文件夹</span></button>' +
      '<label class="ph-search">' + svg('search', 'ph-ic') + '<input id="phQuery" placeholder="搜索项目" maxlength="60"></label>' +
      '</div></div>' +
      '<div class="ph-grid" id="phGrid"></div>' +
      '<div class="ph-foot"></div>';
    /* 挂进 #app 而不是 body：#app 是 position:fixed，本身就是一个层叠上下文 ——
       浮层挂在 body 上就永远压着 #app 里的 #menu（右键 / 下拉那棵树），z-index 写得再大也没用 */
    document.getElementById('app').appendChild(el);
    menuEl = document.createElement('div');
    menuEl.id = 'phmenu';
    el.appendChild(menuEl);
    gridEl = document.getElementById('phGrid');
    crumbEl = document.getElementById('phCrumb');
    queryEl = document.getElementById('phQuery');
    /* 这三颗每次重画都要改文案，build 时一次性拿住，别每帧 querySelector */
    multiEl = el.querySelector('[data-a="multi"]');
    delEl = el.querySelector('[data-a="delsel"]');
    footEl = el.querySelector('.ph-foot');

    queryEl.addEventListener('input', function () { lastQuery = queryEl.value; render(true); });
    queryEl.addEventListener('keydown', function (e) {
      e.stopPropagation();
      if (e.key === 'Escape') { queryEl.value = ''; lastQuery = ''; render(true); }
    });

    el.addEventListener('pointerdown', function (e) { if (!e.target.closest('#phmenu')) closeMenu(); });

    el.addEventListener('click', function (e) {
      var c = e.target.closest('[data-root]');
      if (c) { folder = null; multi = false; picked = {}; render(true); return; }
      var b = e.target.closest('[data-a]');
      if (b) {
        var a = b.getAttribute('data-a'), ids = Object.keys(picked);
        if (a === 'multi') { multi = !multi; picked = {}; render(true); return; }
        if (a === 'mkdir') { AC.Projects.createFolder(folder); render(true); return; }
        if (a === 'movein') {
          if (!ids.length) return;
          var r = b.getBoundingClientRect();
          moveMenu(ids, r.left, r.bottom + 6);
          return;
        }
        if (a === 'delsel') { if (ids.length) removeSome(ids); return; }
      }
      if (e.target.closest('[data-new]')) {
        var rec = AC.Projects.createProject('未命名项目', folder);
        open(rec);
        return;
      }
      var card = e.target.closest('.ph-card[data-id]');
      if (!card) return;
      var rec2 = AC.Projects.byId(card.getAttribute('data-id'));
      if (!rec2) return;
      if (multi) {
        if (picked[rec2.id]) delete picked[rec2.id]; else picked[rec2.id] = 1;
        render(true);
        return;
      }
      open(rec2);
    });

    el.addEventListener('contextmenu', function (e) {
      var card = e.target.closest('.ph-card[data-id]');
      if (!card) return;
      e.preventDefault();
      var rec = AC.Projects.byId(card.getAttribute('data-id'));
      if (rec) cardMenu(rec, e.clientX, e.clientY);
    });
  }

  AC.Home = {
    /** 启动时首页有没有亮过：自测拿它核对「打开软件第一屏就是项目页」 */
    bootShown: false,

    init: function (a) {
      app = a;
      build();
      /* 小图档是异步落地的：ready 那一趟顺手补画首页封面（收着的时候什么都不做） */
      var prev = AC.mediaReady;
      AC.mediaReady = function () {
        if (prev) prev();
        if (isOpen()) later();
      };
    },

    show: function () {
      closeMenu();
      AC.Projects.touchCurrent(app.doc, app.storage.key);
      picked = {}; multi = false;
      el.classList.add('on');
      render(true);
    },

    hide: function () { el.classList.remove('on'); closeMenu(); render.sig = ''; },

    isOpen: isOpen,

    /** 自测用：当前这一屏的卡片数据 */
    debug: function () {
      return { open: isOpen(), folder: folder, multi: multi, picked: Object.keys(picked).length,
        cards: render.list ? render.list.length : 0, query: lastQuery };
    }
  };
})(window.AC = window.AC || {});
