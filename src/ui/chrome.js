(function (AC) {
  'use strict';

  var ICONS = {
    select: '<path d="M5 3l14 8-6 1.6L10.6 19z"/>',
    note: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8 9h8M8 13h6"/>',
    text: '<path d="M5 6h14M12 6v13M9 19h6"/>',
    image: '<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><circle cx="9" cy="10" r="1.6"/><path d="M4 17l4.5-4.5L13 17l3-3 4 4"/>',
    video: '<rect x="3.5" y="5.5" width="17" height="13" rx="2.5"/><path d="M10.5 9.5l4.5 2.5-4.5 2.5z" fill="currentColor" stroke="none"/>',
    connect: '<path d="M4 12h9"/><path d="M13 12l-3.5-3.5M13 12l-3.5 3.5"/><circle cx="19" cy="12" r="2.4"/>',
    /* 「一键识别」那颗：四角扫描框 + 中间一道横线（读起来就是"扫一遍这段字"） */
    scan: '<path d="M4 8.5V4h4.5M20 8.5V4h-4.5M4 15.5V20h4.5M20 15.5V20h-4.5"/><path d="M7 12h10"/>',
    fit: '<path d="M4 9V4h5M20 15v5h-5M20 9V4h-5M4 15v5h5"/>',
    /* 右下角那颗「回到原点」：中心一个点 + 四条短十字准线 */
    origin: '<circle cx="12" cy="12" r="2.3"/><path d="M12 3.4v4.4M12 16.2v4.4M3.4 12h4.4M16.2 12h4.4"/>',
    /* 顶栏那三颗各配一个：项目主页（四宫格）/ 设置（齿轮）/ 工程切换（两条对向箭头） */
    grid: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.6"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.6"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.6"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.6"/>',
    gear: '<circle cx="12" cy="12" r="3.2"/><path d="M12 3.6v2.3M12 18.1v2.3M3.6 12h2.3M18.1 12h2.3M6.1 6.1l1.6 1.6M16.3 16.3l1.6 1.6M17.9 6.1l-1.6 1.6M7.7 16.3l-1.6 1.6"/>',
    swap: '<path d="M4 8.5h13l-3.4-3.4M20 15.5H7l3.4 3.4"/>',
    /* 顶栏最左那颗「返回」：一支朝前的左箭头 */
    back: '<path d="M19 12H5.6"/><path d="M11.4 6.2L5.6 12l5.8 5.8"/>',
    /* 「设置 · 模型API」那一屏用的几颗 */
    eye: '<path d="M2.5 12S6 6.5 12 6.5 21.5 12 21.5 12 18 17.5 12 17.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.6"/>',
    eyeoff: '<path d="M4 4l16 16"/><path d="M9.6 5.6A9.7 9.7 0 0112 5.4c6 0 9.5 6.6 9.5 6.6a17 17 0 01-3.3 4.1M6.3 7.9A17 17 0 002.5 12S6 18.6 12 18.6a9.6 9.6 0 003.4-.6"/>',
    copy: '<rect x="9" y="9" width="11" height="11" rx="2.2"/><path d="M15 9V6.2A2.2 2.2 0 0012.8 4H6.2A2.2 2.2 0 004 6.2v6.6A2.2 2.2 0 006.2 15H9"/>',
    minus: '<path d="M5 12h14"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    key: '<circle cx="8" cy="8" r="4"/><path d="M10.9 10.9L20 20M17 17l2-2M14 14l2.2-2.2"/>',
    search: '<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/>',
    funnel: '<path d="M3.5 5.5h17l-6.5 8v6l-4-2v-4z"/>',
    sync: '<path d="M20 11a8 8 0 00-14-4.6L4 8"/><path d="M4 13a8 8 0 0014 4.6L20 16"/><path d="M4 8V4.5M20 16v3.5"/>',
    zoomin: '<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5M11 8.5v5M8.5 11h5"/>',
    zoomout: '<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5M8.5 11h5"/>',
    ref: '<rect x="4" y="5" width="16" height="14" rx="2.5" stroke-dasharray="3 2.5"/><path d="M8.5 15l2.5-3 2 2.2 2.5-3.2"/>',
    expand: '<path d="M9 4H4v5M15 20h5v-5M4 4l6 6M20 20l-6-6"/>',
    shrink: '<path d="M10 4v5H5M14 20v-5h5M5 9l5 5M19 15l-5-5"/>',
    trans: '<path d="M4 6h8M8 4v2M10 6c0 4-3 7-6 8M6 10c1.5 2.5 3.5 4 6 5"/><path d="M13 20l3.5-9 3.5 9M14.4 17h4.2"/>',
    user: '<circle cx="12" cy="8.5" r="3.5"/><path d="M5 20c1-3.6 3.6-5.4 7-5.4s6 1.8 7 5.4"/>',
    paste: '<path d="M9.5 4H7a2 2 0 00-2 2v13a2 2 0 002 2h10a2 2 0 002-2V6a2 2 0 00-2-2h-2.5"/><rect x="9.5" y="2.5" width="5" height="3" rx="1"/><path d="M12 16v-6m0 0l-2 2m2-2l2 2"/>',
    bolt: '<path d="M13 3L5 14h5l-1 7 8-11h-5z"/>',
    up: '<path d="M12 19V6M6 11l6-6 6 6"/>',
    down: '<path d="M6 9.5l6 6 6-6"/>',
    pencil: '<path d="M4 20l1-4L16.5 4.5a2.1 2.1 0 013 3L8 19z"/><path d="M14.5 6.5l3 3"/>',
    chevron: '<path d="M6 9.5l6 6 6-6"/>',
    /* 文本节点被当参考引用时，缩略图封面那颗：四条左对齐横杠、最后一条短一截。
       比例照用户 2026-10-18 那张截图量的（杠宽 : 高 = 19:19，四档间距 5.3、杠厚 3.2、短杠 13/19） */
    txref: '<g fill="currentColor" stroke="none"><rect x="1.5" y="2" width="21" height="3.4"/>' +
      '<rect x="1.5" y="8" width="21" height="3.4"/><rect x="1.5" y="14" width="21" height="3.4"/>' +
      '<rect x="1.5" y="20" width="14" height="3.4"/></g>',
    panelR: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M14.5 4.5v15"/>'
  };

  function svg(name) {
    return '<svg viewBox="0 0 24 24">' + (ICONS[name] || '') + '</svg>';
  }

  var TOOL_LABELS = { text: '文本', image: '图片', video: '视频', connect: '连线' };

  function UI(app) {
    this.app = app;
    this.chrome = document.getElementById('chrome');
    /* 操作提示气泡按用户 2026-10-21 的要求**默认关掉、界面上不再给开关**（右键菜单那一颗也删了）：
       只有当场标了 serious=1 的才弹 —— 判据见 UI.prototype.toast。 */
    this.build();
  }

  UI.prototype.build = function () {
    var app = this.app, self = this;

    /* ---- 顶栏（通栏：左右两栏都在它下面，见参考截图） ----
       2026-10-15 定的是「最左设置 / 中工程名 / 右工程切换+项目主页」；2026-10-17 用户改口两次：
       ① **功能钮从右往左排 = 设置、工程切换、项目主页**（设置挪到最右）；
       ② **最左那颗换成「← 返回」**（回「我的项目」首页）。工程名仍是绝对居中，不随两边按钮多少而偏。
       从顶栏拿掉的那些没丢功能：账号管理器有自己那颗 « 和栏外的「账号管理器」页签；导出 PNG / 导出工程 /
       打开工程 / 我的项目都在画布空白处的右键菜单里；撤销重做走 Ctrl+Z / Ctrl+Shift+Z；
       「适应画布」「资产管理」挪到画布右下角那一排（见下面 #hud）。 */
    var top = document.createElement('div');
    top.id = 'topbar';
    top.innerHTML =
      '<button class="iconbtn" data-a="back" title="返回「我的项目」">' + svg('back') + '<span>返回</span></button>' +
      '<div class="brand"><input id="docTitle" value="' + app.doc.title + '" maxlength="60"></div>' +
      '<div class="spacer"></div>' +
      '<span id="savedState" style="color:var(--text-dim);font-size:12px;margin-right:8px"></span>' +
      '<button class="iconbtn" data-a="home" title="回到「我的项目」首页">' + svg('grid') + '<span>项目主页</span></button>' +
      '<button class="iconbtn" data-a="switch" id="btnSwitch" title="切换工程，或新建一个">' + svg('swap') + '<span>工程切换</span></button>' +
      '<button class="iconbtn" data-a="settings" title="设置">' + svg('gear') + '<span>设置</span></button>';
    /* 顶栏挂在 #app 上（要通栏），不再住在 #chrome 里 —— #chrome 跟画布一样被左右两栏夹着 */
    document.getElementById('app').appendChild(top);

    function newProject() {
      var par = (AC.Projects.current() || {}).parent || null;
      var rec = AC.Projects.createProject('未命名项目', par);
      app.openProject(rec);
      app.ui.toast('已新建项目「' + rec.name + '」，要回列表在左边点「项目主页」');
    }

    /** 「工程切换」那一屏：按最近编辑排，当前这份打勾，「新建项目」收在最后 */
    function switchMenu(btn) {
      var cur = AC.Projects.currentId();
      var all = AC.Projects.list().filter(function (x) { return x.kind === 'proj'; })
        .sort(function (a, b) { return (b.mtime || 0) - (a.mtime || 0); });
      var top20 = all.slice(0, 20);
      var items = top20.map(function (rec) {
        return { label: rec.name, checked: rec.id === cur, action: function () {
          if (rec.id !== AC.Projects.currentId()) app.openProject(rec);
        } };
      });
      if (!items.length) items.push({ label: '还没有工程', action: function () { void 0; } });
      items.push({ sep: true });
      if (all.length > top20.length) {
        items.push({ label: '更多工程…（共 ' + all.length + ' 个）', action: function () { AC.Home.show(); } });
      }
      items.push({ label: '新建项目', action: newProject });
      /* #menu 是 #chrome 的子元素，坐标要从窗口换成相对 #chrome，否则整块往右下偏一栏 + 一顶栏 */
      var cr = document.getElementById('chrome').getBoundingClientRect();
      var r = btn.getBoundingClientRect();
      app.menu.show(r.left - cr.left, r.bottom - cr.top + 4, items, { right: r.right - cr.left });
    }

    top.addEventListener('click', function (e) {
      var b = e.target.closest('[data-a]');
      if (!b) return;
      var a = b.getAttribute('data-a');
      var acts = {
        'home': function () { AC.Home.show(); },
        /* 「返回」和「项目主页」是同一个去处（这应用里没有别的"上一页"可回）：
           一个钉在最左当返回箭头，一个钉在右边当入口，用户 2026-10-17 两张截图都要的。 */
        'back': function () { AC.Home.show(); },
        'settings': function () { AC.Settings.show(); },
        'switch': function () { switchMenu(b); }
      };
      if (acts[a]) acts[a]();
    });

    this.titleInput = document.getElementById('docTitle');
    this.titleInput.addEventListener('input', function () {
      app.doc.title = self.titleInput.value;
      app.storage.autosave();
    });
    this.titleInput.addEventListener('blur', function () { app.input.space = false; });

    /* ---- 右下角那一排（用户 2026-10-17 两张截图）----
       上排：回到原点（绿框那颗，从下排挪上来的）+ 资产管理；下排：适应画布 + 缩放药丸。
       两列 grid：左列 = 38 方钮，右列 = 缩放药丸自己撑出来的宽，「资产管理」挂同一列就自动和药丸等宽。 */
    var hud = document.createElement('div');
    hud.id = 'hud';
    hud.innerHTML =
      '<button class="hud-btn sq" data-h="origin" title="回到原点（画布中心对到 0,0）">' + svg('origin') + '</button>' +
      '<button class="hud-btn" data-h="assets" id="btnAssets" title="收起 / 展开右边资产管理">' +
        svg('panelR') + '<span>资产管理</span></button>' +
      '<button class="hud-btn sq" data-h="fit" title="适应画布 (Ctrl+2)">' + svg('fit') + '</button>' +
      '<div id="zoombbar">' +
        '<button class="iconbtn" data-z="out" title="缩小">' + svg('zoomout') + '</button>' +
        '<span id="zoomPct" title="点击回到 100%">100%</span>' +
        '<button class="iconbtn" data-z="in" title="放大">' + svg('zoomin') + '</button>' +
      '</div>';
    this.chrome.appendChild(hud);
    /* 空画布那三行引导（用户 2026-10-21 写的原话，一个字都别改）：
       画布上一张卡片都没有时钉在视口正中；建了节点 / 拖进图片或视频 → 立刻消失，删干净又回来。
       字号 48 / 32 / 16 是**屏幕像素**（这是软件给他的话，不是画布上的东西，不跟缩放走），
       第一道行距（SanTian Canvas → 画布已准备好）**8**，第二道 **16**；
       SanTian Canvas 那颗 **rgb(242,201,76)**（他 2026-10-21 点名的黄，跟提示词里【参考图N】同一个色号），第二行 78% 白。
       `pointer-events:none` 是必须的：它压在画布正中，挡着就没法右击建卡了。 */
    var hint = document.createElement('div');
    hint.id = 'cvHint';
    hint.innerHTML = '<b class="h-brand">SanTian Canvas</b><b class="h-sub">画布已准备好</b>' +
      '<span>鼠标右击，你的漫剧，一键结果</span>';
    this.chrome.appendChild(hint);
    this.emptyHint = hint;
    this.emptyOn = null;
    hud.addEventListener('click', function (e) {
      var z = e.target.closest('[data-z]');
      if (z) {
        app.cmd.zoomTo(app.camera.scale * (z.dataset.z === 'in' ? 1.25 : 0.8));
        return;
      }
      if (e.target.id === 'zoomPct') { app.cmd.actualSize(); return; }
      var b = e.target.closest('[data-h]');
      if (!b) return;
      /* 顶栏那颗「资产」搬下来了；账号池的开关仍在它自己栏子上 */
      if (b.dataset.h === 'assets') AC.Assets.toggle();
      else if (b.dataset.h === 'fit') app.cmd.fitView();
      else {
        app.camera.x = -app.camera.vw / 2 / app.camera.scale;
        app.camera.y = -app.camera.vh / 2 / app.camera.scale;
        self.updateGrid(); self.invalidate();
      }
    });
    this.zoomPct = document.getElementById('zoomPct');

    /* ---- toast ---- */
    var toast = document.createElement('div');
    toast.id = 'toast';
    this.chrome.appendChild(toast);
    this.toastEl = toast;
  };

  UI.prototype.invalidate = function () { this.app.renderer.invalidate(); };

  UI.prototype.setTool = function (id) {
    var app = this.app;
    app.tool = id;
    var wrap = app.stageWrap;
    wrap.className = '';
    if (id !== 'select') wrap.classList.add('tool-' + id);
    this.setCursor(id === 'connect' ? 'crosshair' : null);
    /* 「抓手」这一档整个删了（只有隐藏的 H 能进，进去就像"画布坏了"）：见 src/core/input.js 的 keydown 注释 */
    if (id !== 'select') app.ui.toast('已切换到' + (TOOL_LABELS[id] || id) + '工具，按 V 回到选择');
  };

  UI.prototype.setCursor = function (c) {
    this.app.canvas.style.cursor = c || (this.app.tool === 'select' ? 'default' : 'copy');
  };

  UI.prototype.updateGrid = function () {
    var cam = this.app.camera, el = this.app.stageWrap;
    var step = cam.gridStep() * cam.scale;
    el.style.backgroundSize = step + 'px ' + step + 'px';
    el.style.backgroundPosition = (-cam.x * cam.scale) + 'px ' + (-cam.y * cam.scale) + 'px';
  };

  UI.prototype.updateZoom = function () {
    var t = AC.pctOf(this.app.camera.scale) + '%';
    if (this.zoomPct) this.zoomPct.textContent = t;
  };

  /** 气泡只有**当场标了 serious=1 的才弹**（用户 2026-10-21：默认关掉操作提示气泡，严重的要显示）。
      哪算严重，一条判据：**他点了 / 按了，可那件事没发生**（报错、被拒、要他补一步、数据有风险、
      结果和他选的不一样、东西落到他看不见的地方）—— 不响他就以为软件没反应。
      反过来"事情已经发生"的回执（「已导出…」「已切换…」「匹配到 N 张」）和一切过程播报都不响：
      那些在画布上本来就看得见。分类只认调用点上这个标记，不认文字长相（别拿"以 … 结尾"去猜）。 */
  UI.prototype.toast = function (msg, serious) {
    if (!serious) return;
    var d = document.createElement('div');
    d.textContent = String(msg == null ? '' : msg);
    this.toastEl.appendChild(d);
    setTimeout(function () { d.style.opacity = '0'; d.style.transition = 'opacity .3s'; }, 2000);
    setTimeout(function () { d.remove(); }, 2400);
  };

  UI.prototype.setSavedState = function (t) {
    var el = document.getElementById('savedState');
    if (el) el.textContent = t;
  };

  UI.prototype.refresh = function () {
    var app = this.app;
    if (this.titleInput && document.activeElement !== this.titleInput) this.titleInput.value = app.doc.title;
    this.updateZoom();
    /* 右下角那颗「资产管理」还亮 / 暗（账号池的开关在它自己栏子上，撤销重做走键盘）；
       资产清单跟着刷（它内部按签名去重，没变不重画） */
    var ba = document.getElementById('btnAssets');
    if (ba) ba.classList.toggle('on', !document.getElementById('app').classList.contains('asset-closed'));
    if (AC.Assets) AC.Assets.refresh();
  };

  /** 空画布那两句引导：一张卡片都没有时显示在视口正中，有了就没了。
      由渲染帧调（跟这一帧一起翻，不会慢一拍）—— 挂在 refresh 上会漏：撤销、批量删、换工程
      这些直接改 doc.nodes 的路径不叫 ui.refresh()。值没变就不碰 DOM（每帧都要问一次）。 */
  UI.prototype.syncEmpty = function () {
    if (!this.emptyHint) return;
    var none = !this.app.doc.nodes.length;
    if (this.emptyOn === none) return;
    this.emptyOn = none;
    this.emptyHint.classList.toggle('on', none);
  };

  /* ------------------------------------------------------------------ */
  /* 就地文字编辑：DOM textarea 叠在节点上                                */
  /* ------------------------------------------------------------------ */

  function Editor(app) {
    this.app = app;
    this.el = document.getElementById('textEditor');
    this.active = false;
    this.big = false;
    this.id = null;
    this.before = null;
    var self = this;
    /* 展开态的两件套：一层遮罩 + 窗右上角那颗「收起」。挂进 #chrome（#app 里），
       挂到 body 上会被 #app 那个层叠上下文整块压住（踩过：菜单看得见点不着） */
    var chrome = document.getElementById('chrome');
    this.chrome = chrome;
    this.scrim = document.createElement('div');
    this.scrim.id = 'tx-scrim';
    /* 展开态那块面板：跟 #genpanel.big 一个结构 —— 顶上那一排放 ⤡，下面才是文字区。
       文字区自己滚，滚上去的字不会从 padding 那儿钻到 ⤡ 底下去（只给 textarea 加 padding-top 就会那样）。 */
    this.box = document.createElement('div');
    this.box.id = 'tx-big';
    var head = document.createElement('div');
    head.className = 'tx-head';
    this.box.appendChild(head);
    this.closer = document.createElement('button');
    this.closer.type = 'button';
    this.closer.id = 'tx-close';
    this.closer.title = '收起（保留改动）';
    this.closer.innerHTML = svg('shrink');
    chrome.appendChild(this.scrim);
    chrome.appendChild(this.box);
    chrome.appendChild(this.closer);
    this.scrim.addEventListener('pointerdown', function (e) { e.stopPropagation(); self.commit(); });
    this.closer.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
    this.closer.addEventListener('click', function (e) { e.stopPropagation(); self.commit(); });
    this.el.addEventListener('input', function () { self.sync(); });
    this.el.addEventListener('keydown', function (e) {
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); self.cancel(); }
      else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); self.commit(); }
    });
    this.el.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
  }

  Editor.prototype.begin = function (id, opts) {
    var app = this.app;
    var n = app.doc.byId(id);
    if (!n || n.locked || AC.isMedia(n) || n.type === 'frame') return;
    this.id = id;
    this.active = true;
    this.big = !!(opts && opts.big);
    this.before = JSON.stringify(app.doc.toJSON(false));
    app.editingId = id;
    app.selection.only(id);
    var el = this.el;
    el.value = n.text || '';
    el.style.display = 'block';
    /* 展开 = 把这一个输入框搬进那块面板里（不展开就搬回 #chrome）：
       就地编辑和展开共用同一个框、同一套写回，不用维护第二份元素 */
    if (this.big && el.parentNode !== this.box) this.box.appendChild(el);
    if (!this.big && el.parentNode !== this.chrome) this.chrome.appendChild(el);
    this.scrim.classList.toggle('on', this.big);
    this.box.classList.toggle('on', this.big);
    this.closer.style.display = this.big ? 'grid' : 'none';
    this.layout();
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
    app.renderer.invalidate();
    app.ui.refresh();
  };

  Editor.prototype.layout = function () {
    var app = this.app, n = app.doc.byId(this.id);
    if (!n) return;
    var cam = app.camera, el = this.el;
    var lh = n.fontSize * (n.lineHeight || 1.4) * cam.scale;
    if (this.big) {
      /* 展开窗跟提示词框那颗 ⤢ 展开的是同一副长相：同一块面板（#141414、圆角 20、阴影）、
         同一层遮罩，⤡ 收在右上角那一排、字从它下面开始。
         宽和高都照提示词框那扇窗的尺码（app.genPanel.bigSize() 是唯一算它的地方，
         两边各算各的就对不上 —— 用户 2026-10-18：「高度与宽度都跟下拉框展开的一致」）。
         这一扇底下没有字数条/参考图/按钮那几排，那点高度归文字区，字因此比它多几行。 */
      var cw = app.canvas.clientWidth, ch = app.canvas.clientHeight;
      /* #509（用户 2026-11-16 两张截图）：**识别卡展开后的字号固定住**，用它自己那档 `AC.RECOG.text.font`，
         不拿 `n.fontSize` —— 展开窗整扇是"屏幕上"的尺码（`bigSize()` 按画布客户区算，不乘缩放），
         里面却铺的是卡片那块文字，所以字号只认卡片自己那档定稿值，跟画布当前缩解放开。
         #512 之后识别卡的**世界**字号也是这一档（`AC.recogK` 恒为 1，卡跟画布一起放大缩小），
         所以这两档现在是同一个数；留着这层不是兜底，是因为展开窗的尺码和画布缩放本来就无关。
         普通文本卡照 `n.fontSize` —— 那是用户自己定的那档（他截图2 要参考的就是这一档）。
         就地编辑那一层（下面 else 分支）**照旧用 n.fontSize** —— 那层要正好盖在卡片画出来的字上，
         换成定值就会对不齐、行高错位。 */
      var bigFont = n.recog ? (AC.RECOG.text.font || 14) : n.fontSize;
      var lb = bigFont * (n.recog ? (AC.RECOG.text.lh || 1.6) : (n.lineHeight || 1.4));
      var sz = app.genPanel && app.genPanel.bigSize ? app.genPanel.bigSize() :
        { w: Math.min(Math.round(618 * 54 / 42), cw - 16), h: Math.min(ch - 16, Math.round(22.4 * 35) + 199) };
      var w = sz.w, h = sz.h;
      var left = Math.max(8, Math.round((cw - w) / 2)), top = Math.max(8, Math.round((ch - h) / 2));
      el.classList.add('big');
      this.box.style.left = left + 'px';
      this.box.style.top = top + 'px';
      this.box.style.width = w + 'px';
      this.box.style.height = h + 'px';
      /* 输入框的宽高归那块面板的 flex 管：就地编辑留下的内联几何要清掉，不然会压住布局 */
      el.style.left = el.style.top = el.style.width = el.style.height = '';
      el.style.fontSize = bigFont + 'px';
      el.style.lineHeight = lb + 'px';
      el.style.overflowY = 'auto';
      /* 颜色/字体在这儿写一遍：内联样式会留着上一次就地编辑那次的值（编辑过便签就会留它那层黄底）。
         底色反过来要清空 —— 让 CSS 里那块面板（#141414）说话，内联的一压就没了。 */
      el.style.color = n.color;
      el.style.background = '';
      el.style.textAlign = n.align;
      el.style.fontFamily = AC.FONT_STACK;
      this.closer.style.left = (left + w - 14 - 30) + 'px';
      this.closer.style.top = (top + 14) + 'px';
      return;
    }
    el.classList.remove('big');
    /* 输入框就盖在"能写字的那块"上（AC.textInner：上边让出右上角那颗 ⤢ 那一排），
       这样双击进去光标落点、折行、能显示几行都跟卡片画出来的一模一样 */
    var TI = AC.textInner(n);
    var s = cam.toScreen(TI.x, TI.y);
    el.style.left = s.x + 'px';
    el.style.top = s.y + 'px';
    el.style.width = Math.max(10, TI.w * cam.scale) + 'px';
    el.style.height = Math.max(lh, TI.h * cam.scale) + 'px';
    el.style.fontSize = (n.fontSize * cam.scale) + 'px';
    el.style.lineHeight = lh + 'px';
    /* 文本卡片超过 18 行不再长框（见 renderer.autoHeight）→ 就地编辑那个框也得能滚 */
    el.style.overflowY = n.type === 'text' ? 'auto' : 'hidden';
    el.style.color = n.color;
    el.style.textAlign = n.align;
    el.style.fontFamily = AC.FONT_STACK;
    el.style.background = n.type === 'note' ? n.background : 'transparent';
  };

  Editor.prototype.sync = function () {
    var app = this.app, n = app.doc.byId(this.id);
    if (!n) return;
    n.text = this.el.value;
    AC.autoHeight(app.measureCtx, n);
    this.layout();
    app.renderer.invalidate();
  };

  Editor.prototype.commit = function () {
    var app = this.app;
    if (!this.active) return;
    var n = app.doc.byId(this.id);
    var before = this.before;
    var now = JSON.stringify(app.doc.toJSON(false));
    /* 刚才在框里滚到哪儿，收起后卡片就停在哪儿（不然一收就跳回开头，正看的那句没了） */
    if (n) app.textScroll[n.id] = this.el.scrollTop;
    this.close();
    if (n && before !== now) {
      app.history.pushRaw(before);
      app.storage.autosave();
    }
    app.renderer.invalidate();
    app.ui.refresh();
  };

  Editor.prototype.cancel = function () {
    var app = this.app;
    if (!this.active) return;
    var n = app.doc.byId(this.id);
    if (n && this.before) {
      var o = JSON.parse(this.before);
      var rec = o.nodes.filter(function (x) { return x.id === n.id; })[0];
      if (rec) { n.text = rec.text; n.h = rec.h; }
    }
    this.close();
    app.renderer.invalidate();
    app.ui.refresh();
  };

  Editor.prototype.close = function () {
    this.active = false;
    this.big = false;
    this.id = null;
    this.before = null;
    this.app.editingId = null;
    this.el.classList.remove('big');
    this.el.style.display = 'none';
    this.scrim.classList.remove('on');
    this.box.classList.remove('on');
    this.closer.style.display = 'none';
    /* 输入框搬回 #chrome：不展开的时候它是盖在卡片上的那一层，不该留在面板里 */
    if (this.el.parentNode !== this.chrome) this.chrome.appendChild(this.el);
    this.el.blur();
  };

  AC.UI = UI;
  AC.Editor = Editor;
  AC.iconSvg = svg;
})(window.AC = window.AC || {});
