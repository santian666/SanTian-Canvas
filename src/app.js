/* MG-WM:MG-MPSK-KMKY-TDQC-QW3L:微信-叁天 */
(function () {
  'use strict';
  var AC = window.AC;

  /* ------------------------------------------------------------------ */

  function Renderer(app, canvas) {
    this.app = app;
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.dirty = true;
    this.guides = null;
    this.cuts = [];
    this.dotAnim = {};
    this.tilt = {};
    this.dpr = 1;
    this.w = 1;
    this.h = 1;
    var self = this;
    /* ⚠ 一帧里抛异常**绝不能把整条 rAF 链带走**：这条链一断，画布从此不再重绘，表现出来就是
       "卡片拖不动、选不中、点什么都没反应"，而且只能重启软件（用户 2026-11-02 16:5x 报的那次，
       审计里最像的一条就是 drawTiltCard 拿到 NaN 尺寸 → drawImage 抛 IndexSizeError）。
       这里兜住：记下这一帧的错（`app.renderer.帧错`，现场要看就取这一格）、响一声、然后继续排下一帧。 */
    this.帧错 = null;
    this.loop = function () {
      try { self.frame(); }
      catch (e) {
        var 话 = String((e && (e.message || e)) || '未知');
        if (!self.帧错 || self.帧错.话 !== 话) {
          self.帧错 = { 话: 话, 几次: 1, 何时: new Date().toISOString() };
          try { self.app.ui.toast('画布有一帧画不出来：' + 话 + '（已跳过那一帧，其余照常）', 1); }
          catch (e2) { void e2; }
        } else self.帧错.几次++;
      }
      AC.raf(self.loop);
    };
    /* 媒体元素异步就绪，就绪那一帧要重画，否则节点一直是空的 */
    /* 图片/视频是异步解码的：就绪时重画一次画布，顺带重画面板那排参考图缩略图
       （字节在媒体库里，引用到位前它们只能是空的） */
    AC.mediaReady = function () {
      self.invalidate();
      var a = self.app || window.app;
      if (a && a.genPanel) a.genPanel.paintRefs();
    };
    this.resize();
    AC.raf(this.loop);
  }

  Renderer.prototype.invalidate = function () { this.dirty = true; };

  /** 刚连上的那条线闪一下（画出来 + 目标端脉冲）。
      故意放在渲染器上而不是 edge 字段里：写进 edge 就会被自动保存存进工程，
      下次打开带着一个过期时间戳，要么不动要么乱动。 */
  Renderer.prototype.flashEdge = function (id) {
    this.flash = { id: id, t0: AC.now() };
    this.invalidate();
  };

  /** 剪断之后线已经不在文档里了，只能把断开那一刻的采样点暂存在渲染器上放完动画 */
  Renderer.prototype.playCut = function (pts, w) {
    this.cuts.push({ pts: pts, mid: pts[Math.floor(pts.length / 2)], t0: AC.now(), w: w || 2 });
    this.invalidate();
  };

  /** 每帧维护「+ 圆钮呼出」的状态：选中、悬停、或磁吸源（光标，拉线时是线头）进到吸附范围内的
      媒体节点要长出 +，离开了就收回去。返回是否还有节点在动，用来决定下一帧要不要继续画 */
  Renderer.prototype.layoutDotAnim = function (now, ptr) {
    var app = this.app, want = {}, i;
    /* "光标/线头底下最上面那张卡片"每帧只量一次，别在节点循环里量（1000 个节点就是 O(N²)） */
    var topP = AC.topNodeAt(app.doc, ptr);
    var topC = AC.topNodeAt(app.doc, app.connecting);
    for (i = 0; i < app.doc.nodes.length; i++) {
      var n = app.doc.nodes[i];
      if ((!AC.isCard(n) && n.type !== 'frame') || n.locked || n.hidden) continue;
      if (app.selection.has(n.id)) want[n.id] = 1;
      else {
        var byLine = !!(app.connecting && app.connecting.fromId !== n.id);
        /* 编组里的卡片：没选中就不让它长出来（悬停、光标晃过去都不算），
           只有正在拉线那一趟例外 —— 线头得落在那颗 + 上才接得上组里的卡 */
        if (AC.dotNeedsSel(n) && !byLine) continue;
        if (n.id === app.hoverId) want[n.id] = 1;
        else {
          /* 靠距离呼出的那颗，磁吸源底下压着别的卡片时不算数（跟 renderer 的 dotsWanted 同一套） */
          var mag = byLine ? { x: app.connecting.x, y: app.connecting.y } : ptr;
          if (AC.dotNear(n, mag) && !AC.dotBlocked(app.doc, n, mag, byLine ? topC : topP)) want[n.id] = 1;
        }
      }
    }
    var da = this.dotAnim;
    for (var id in want) if (!da[id] || !da[id].on) da[id] = { on: 1, t0: now };
    var busy = false;
    for (var k in da) {
      /* 正在"长出来"的也要继续刷帧，否则只画了第一帧（几乎看不见）就停住不动了 */
      if (want[k]) { if (now - da[k].t0 < AC.DOT_ANIM_MS) busy = true; continue; }
      if (da[k].on) { da[k] = { on: 0, t0: now }; busy = true; }
      else if (now - da[k].t0 < AC.DOT_ANIM_MS) busy = true;
      else delete da[k];
    }
    return busy;
  };

  /** 拖线时线头压在哪个图文节点边框上，那张卡就朝鼠标那边倒下去：
      斜多少由鼠标离线卡中心多远决定（-1~1，两个方向同时算），所以是"随鼠标位置"连续变，
      不是碰到就定死一个角度。用鼠标真实位置而不是吸附后的线头 —— 线头一吸住就钉死了。
      离开边框缓动回正；指数缓动跟帧率无关。返回是否还在动，用来决定下一帧要不要继续画 */
  Renderer.prototype.layoutTilt = function (now) {
    var app = this.app, c = app.connecting, want = null, k, q;
    if (c && c.snap && c.snap.d <= AC.TOUCH_GLOW) {
      var sn = app.doc.byId(c.snap.id);
      if (sn && AC.isCard(sn) && !sn.hidden && !sn.locked) {
        var px = c.rawX === undefined ? c.x : c.rawX;
        var py = c.rawY === undefined ? c.y : c.rawY;
        want = { id: sn.id,
          ux: AC.clamp((px - (sn.x + sn.w / 2)) / (sn.w / 2 + AC.NODE_TILT_REF), -1, 1),
          uy: AC.clamp((py - (sn.y + sn.h / 2)) / (sn.h / 2 + AC.NODE_TILT_REF), -1, 1) };
      }
    }
    var t = this.tilt;
    if (want) {
      if (!t[want.id]) t[want.id] = { ux: 0, uy: 0, tx: want.ux, ty: want.uy, last: now };
      else { t[want.id].tx = want.ux; t[want.id].ty = want.uy; }
    }
    var busy = false;
    for (k in t) {
      q = t[k];
      if (!want || k !== want.id) { q.tx = 0; q.ty = 0; }
      var dt = Math.max(0, now - q.last);
      q.last = now;
      var f = 1 - Math.exp(-dt / AC.NODE_TILT_TAU);
      q.ux += (q.tx - q.ux) * f;
      q.uy += (q.ty - q.uy) * f;
      if (Math.abs(q.tx - q.ux) > 0.004 || Math.abs(q.ty - q.uy) > 0.004) busy = true;
      else {
        q.ux = q.tx; q.uy = q.ty;
        if (!q.tx && !q.ty) delete t[k];
      }
    }
    return busy;
  };

  Renderer.prototype.resize = function () {
    var dpr = window.devicePixelRatio || 1;
    var w = this.canvas.clientWidth || window.innerWidth;
    var h = this.canvas.clientHeight || window.innerHeight;
    this.dpr = dpr; this.w = w; this.h = h;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.app.camera.viewport(w, h);
    this.invalidate();
  };

  /* 视野里有没有正在播的视频 —— 有就得逐帧重画（画面在动）。
     ⚠ 只看视野里的：300 段视频的工程里，划到别处去以后那一屏还在"播"，
     按全表判就把整块画布钉成 60fps 常驻重绘，白白吃掉一帧预算（用户 2026-10-20 的极端规模那一档）。
     屏幕外的元素本来还在播，等划回来再补画也来得及。 */
  function hasPlaying(doc, cam, W, H) {
    var x0 = cam.x, y0 = cam.y, x1 = cam.x + W / cam.scale, y1 = cam.y + H / cam.scale;
    for (var i = 0; i < doc.nodes.length; i++) {
      var n = doc.nodes[i];
      if (n.type !== 'video' || !n.src || !n.playing || n.hidden) continue;
      if (n.x > x1 || n.x + n.w < x0 || n.y > y1 || n.y + n.h < y0) continue;
      return true;
    }
    return false;
  }

  Renderer.prototype.frame = function () {
    var app = this.app;
    if (!this.dirty) return;
    this.dirty = false;
    /* 空画布那两句引导跟着这一帧一起翻：卡片刚画掉 / 刚画出来的同一帧，文字就跟着没了 / 回来了。
       挂在 ui.refresh() 上会漏 —— 有一批直接改 doc.nodes 的路径（撤销、批量删、换工程）不叫它。 */
    if (app.ui && app.ui.syncEmpty) app.ui.syncEmpty();

    /* 识别卡那块的大小/字号是定稿值（480×270，#510 #512）：新建、撤销、开老工程之后由这一句刷回去
       （它自己比一眼卡上现值，已经对就什么都不做） */
    AC.fitRecog(app);

    if (app.layoutDirty) {
      app.layoutDirty = false;
      app.doc.nodes.forEach(function (n) { AC.autoHeight(app.measureCtx, n); });
    }
    if (app.editor && app.editor.active) app.editor.layout();
    var tNow = AC.now();
    var worldPtr = app.pointerScreen ? app.camera.toWorld(app.pointerScreen.x, app.pointerScreen.y) : null;
    var dotBusy = this.layoutDotAnim(tNow, worldPtr);
    /* 分开算，不要写成 dotBusy || layoutTilt()：短路会把后面那个每帧更新直接跳过 */
    var tiltBusy = this.layoutTilt(tNow);

    var sceneOpts = {
      dpr: this.dpr, width: this.w, height: this.h,
      selection: app.selection.ids,
      /* 审计⑦（C6）：`Selection` 自己就养着一份 Set（model.js:596 那格），渲染器每帧重建一份是白干
         —— 框选 3000 张时 = 每帧 new Set(3000)。直接把那份交下去；子流程自己拼 opts 没带这一格时，
         渲染器照旧退回"包一份"或数组找，不许判错。 */
      selSet: app.selection.sel,
      selectedEdges: app.selectedEdges,
      /* 这一阵子刚连好的那几根（点画布空白处清空）：什么也没选时它们还露着，见 AC.edgeVis */
      edgeHot: app.hotEdges,
      hover: app.hoverId,
      marquee: app.marquee,
      connecting: app.connecting,
      /* 就地编辑时卡片自己不画字（输入框正好盖在上面，画两层会重影）。
         展开成大窗时输入框跑到屏幕中间了，卡片得照常把字画出来，边打字边看 */
      editing: (app.editor && app.editor.big) ? null : app.editingId,
      textScroll: app.textScroll,
      guides: this.guides,
      flash: this.flash,
      cuts: this.cuts,
      dotAnim: this.dotAnim,
      tilt: this.tilt,
      /* 哪张卡在生成（值 = 这一单在做啥：image / video）：卡片因此被盖成骨架并写上"正在生成中"，导出不带 */
      generating: (app.genPanel && app.genPanel.busyAt) || null,
      /* 这张卡前面还排着几单**没交出去**（豆包只有一扇窗口，同一个输入框一张接一张填）：
          那句就改成「排队中：前面还有 N 单」；一交出去就归 0，改写成"正在生成中"（几条可以同时在建） */
      genAhead: (app.genPanel && app.genPanel.busyAhead) || null,
      /* 卡片上那句话的临时状态（现在是「等待确认生成视频中」那一档）：渲染器照这张表改写那句，空 = 用默认那句 */
      genNote: (app.genPanel && app.genPanel.busyNote) || null,
      /* 正拖着哪张视频卡的进度/音量：条必须一直亮着，不然拖出卡片外它就消失了 */
      vdrag: app.videoDrag || null,
      vdragPart: (app.input && app.input.vctrlPart) || null,
      /* 悬停面板开着哪一块（input 在 pointermove 里定的），画出来必须和点得中的一致 */
      videoPop: app.videoPop || null,
      /* 鼠标正压着哪颗按钮（播放/喇叭/截图/全屏）：给它垫一片暗底当悬停反馈 */
      videoHover: app.videoHover || null,
      /* 光标压在卡片哪个角上：那个角外面画一段白弧（不用先选中就能拖角缩放） */
      hoverHandle: app.hoverHandle || null,
      /* 光标压在谁的名字那一行上：那行字转纯白、铅笔露出来（input 的悬停分支唯一写入） */
      hoverLabel: app.hoverLabel || null,
      hoverExpand: app.hoverExpand || null,
      /* 光标压在识别卡里面那颗「一键识别」上：给它提亮一档（同 ⤢ 那套） */
      hoverRun: app.hoverRun || null,
      /* 正在就地改哪张卡的名字：那一行整个让给输入框，别再画一层字上去 */
      nameEditing: (app.renamer && app.renamer.id) || null,
      pointer: worldPtr
    };
    AC.drawScene(this.ctx, app.doc, app.camera, sceneOpts);

    app.ui.updateGrid();
    app.ui.updateZoom();
    if (app.genPanel) app.genPanel.update();
    if (app.groupBar) app.groupBar.update();
    /* 顺手催一趟后台小图档队列（每帧最多占几毫秒，没活就是个大空判断）。
       不因为它在忙就把画布钉成常驻重绘 —— 每张小图做完自会补一帧 */
    /* 文档内容变了就重新交代一遍后台小图档队列（开档、撤销、粘贴都算），
       然后每帧催它几毫秒。放在绘制之后：先把这一帧画完，再干补档的活。
       ⚠ 审计⑦（C8）：这一格以前写 `self._prefetchedRev` —— `var self = this` 只在构造函数里有，
       原型方法里的 `self` 其实是 `window.self`，那个"已经为哪一版文档补过档"的记号就挂到了 window 上。
       一扇渲染器时碰巧能用；渲染器重建过（换画布、自测里那套）就会跟新渲染器抢同一格、
       把新的那份直接判成"补过了" → 卡片一直空着。改回 this。 */
    if (AC.thumbPrefetchDoc && app.doc._rev !== this._prefetchedRev) {
      this._prefetchedRev = app.doc._rev;
      AC.thumbPrefetchDoc(app.doc);
    }
    if (AC.thumbStep) AC.thumbStep();
    if (this.flash && AC.now() - this.flash.t0 >= AC.EDGE_FLASH_MS) this.flash = null;
    if (this.cuts.length) {
      var t = AC.now();
      this.cuts = this.cuts.filter(function (c) { return t - c.t0 < AC.EDGE_CUT_MS; });
    }
    /* 要不要接着刷：画实线时才有流动高光，这一帧画没画由 drawScene 记下来
       （原来在这儿调 AC.flowNeeded，等于把全部连线再扫一遍 —— 线多了每帧多跑一趟）。
       生成中的卡片也要接着刷：那条亮带会扫，停了就看着像死在那儿。
       线头压在卡片里时的边框流光同理 —— 鼠标停在卡片里不动，光还得接着扫 */
    if (hasPlaying(app.doc, app.camera, this.w, this.h) || this.flash || this.cuts.length || dotBusy || tiltBusy ||
      sceneOpts.sawFlow || sceneOpts.sweepId ||
      (sceneOpts.generating && Object.keys(sceneOpts.generating).length)) this.dirty = true;
  };

  /* ------------------------------------------------------------------ */

  /** 页面骨架由脚本生成，这样正式页和测试页能共用同一份代码 */
  function ensureDom() {
    if (document.getElementById('stage')) return;
    var root = document.createElement('div');
    root.id = 'app';
    root.innerHTML =
      '<div id="stageWrap"><canvas id="stage"></canvas></div>' +
      '<div id="chrome"><textarea id="textEditor" spellcheck="false"></textarea></div>';
    document.body.appendChild(root);
  }
  ensureDom();

  var canvas = document.getElementById('stage');
  var stageWrap = document.getElementById('stageWrap');

  var app = window.app = {
    doc: new AC.Doc('我的画布'),
    selection: new AC.Selection(),
    selectedEdges: [],
    /* 刚连好的线攒在这儿（id → 1）：什么也没选时它们继续露着，鼠标左键点一下画布空白就一起收。
       只是看一眼的位置，不进工程文件 */
    hotEdges: {},
    /* 文本卡片里那框字的滚动位置（按节点 id 记）。只是看的位置，不进工程文件。 */
    textScroll: {},
    tool: 'select',
    hoverId: null,
    /* 光标正压在哪个卡片的哪个角上 → 渲染器在那个角画白弧（免选中拖角的提示） */
    hoverHandle: null,
    /* 光标正压在谁的名字那一行上 → 那行转纯白 + 露出铅笔（input 的悬停分支唯一写入） */
    hoverLabel: null,
    hoverExpand: null,
    /* 光标正压在识别卡里面那颗「一键识别」上 → 那颗底色提亮（input 的悬停分支唯一写入） */
    hoverRun: null,
    pointerScreen: null,
    editingId: null,
    marquee: null,
    connecting: null,
    layoutDirty: false,
    lastShift: false,
    snap: true,
    canvas: canvas,
    stageWrap: stageWrap,
    measureCtx: document.createElement('canvas').getContext('2d')
  };
  app.camera = app.doc.camera;
  /* 选中换了人 → 把"刚连好的那条线"让开。连线平时不露，只在这几种情况露：
       刚连好的那根（selectedEdges 里）、或某一头被选中的那些。
     不挂这一句：连完线再去点别的卡片，那条线会一直白着，Delete 还会把一条看不见的线删掉 */
  app.selection.notify = function () { app.selectedEdges = []; };

  app.renderer = new Renderer(app, canvas);
  app.history = new AC.History(app);
  app.storage = new AC.Storage(app);
  app.hit = new AC.Hit(app);
  app.cmd = new AC.Cmd(app);
  app.ui = new AC.UI(app);
  app.menu = new AC.Menu(app);
  app.editor = new AC.Editor(app);
  app.genPanel = new AC.GenPanel(app, document.getElementById('chrome'));
  app.groupBar = new AC.GroupBar(app, document.getElementById('chrome'));
  app.renamer = new AC.Renamer(app);
  app.tools = { set: function (id) { app.ui.setTool(id); } };
  app.input = new AC.Input(app, canvas);
  AC.Pool.init();
  AC.Assets.init(app);
  AC.Home.init(app);
  AC.Settings.init(app);

  app.onHistoryChange = function () { app.ui.refresh(); };

  /** 换一份工程来编辑：先把手上这份写回它自己的文档键，再读目标那份。
      字节都在公共媒体库里，所以切工程不用搬素材，引用照样能解出来。 */
  app.openProject = function (rec) {
    app.storage._blockWrites = false;   // 默认放行；下面只有文档损坏且无法备份时才重新锁写
    app.storage.flush(true);            // 先把当前这份同步写回它自己的键（修 B1：不再把 A 写进 B）
    AC.Projects.setCurrent(rec.id);
    app.storage.key = AC.Projects.docKey(rec);
    app.storage.last = null;            // 文档/键都换了，下一份从空白基线开始记
    app.storage.enabled = true;
    app.history.reset();
    var o = app.storage.load();
    if (o && o.__corrupt) {
      /* 文档已损坏且备份也救不回：把原文另存为 .corrupt（尽量），绝不自动覆盖原键。
         能备份就清空原键让后续自动保存从空白开始；备份不了就锁写，免得把原件冲掉（修 B3）。 */
      var preserved = false;
      try { localStorage.setItem(app.storage.key + '.corrupt', o.raw); preserved = true; } catch (e) {}
      if (preserved) { try { localStorage.removeItem(app.storage.key); } catch (e) {} }
      else { app.storage._blockWrites = true; }
      app.doc.clearAll();
      app.doc.title = rec.name;
      app.cmd.fitView();
      app.ui.toast(preserved
        ? '这份工程文件已损坏，已保留原件副本（.corrupt）并新建空白画布；如需原件可在设置里导出'
        : '这份工程文件已损坏且无法备份，已暂停自动保存以免覆盖原件；请先导出原件', 1);
    } else if (o && o.nodes && o.nodes.length) {
      var savedCam = o.camera || null;
      app.doc.applyJSON(o, true);
      /* 名字以清单为准：在首页改的名，不该被文档里那份旧 title 盖回去
         （往回走也一样 —— 顶栏改名后 flush 会把 title 写回清单） */
      app.doc.title = rec.name;
      if (AC.Media.migrate(app.doc)) app.storage.autosave();
      /* 老工程视图正好停在 1 倍、又没带 zoomBase 记号：搬到默认档上，跟开档时那条一致 */
      if (AC.rebaseLegacyCamera(app.camera, savedCam)) app.storage.autosave();
    } else {
      app.doc.clearAll();
      app.doc.title = rec.name;
      app.cmd.fitView();
    }
    app.selection.clear();
    app.selectedEdges = [];
    app.hotEdges = {};          /* 换工程：上一份攒下的"刚连好的线"不算数 */
    /* 换工程回收内存（审计 B12）：上一份工程读进来的原图字节，这份文档用不着了就放掉 ——
       一千张 2K 各留一份 base64 是几百兆，来回切几个工程就把整台机器吃满。
       后端（磁盘 / 库）那一份一个字节都不动：切回去、撤销回来都还读得到，只是晚一帧画出来。 */
    AC.Media.release(AC.Media.refsOf(app.doc));
    app.editor.close();
    app.layoutDirty = true;
    app.renderer.resize();
    app.ui.setTool('select');
    app.renderer.invalidate();
    app.ui.refresh();
  };

  /* ---------------- 首次内容 ---------------- */

  function seed() {
    var mk = function (type, x, y, extra) {
      var n = AC.makeNode(type, x, y, extra);
      n.z = app.doc.nextZ();
      app.doc.add(n);
      return n;
    };
    mk('text', -560, -380, { text: 'SanTian Canvas', fontSize: 72, color: '#ffffff' });
    var note = mk('note', -560, -250, {
      text: 'Ctrl+滚轮缩放（20%~300%）；滚轮或按住空格拖动平移。\n\n选中节点：四角白块改尺寸，左右白色圆点新建连过来的节点，从圆点拖出去是连线。双击连线把它剪断。',
      background: '#f2c94c', w: 380, h: 250, fontSize: 20
    });
    var img = mk('image', 0, -230, {});
    var vid = mk('video', 0, 130, {});
    app.doc.addEdge(app.doc.makeEdge(note.id, img.id));
    app.doc.addEdge(app.doc.makeEdge(img.id, vid.id, { dashed: true }));
  }

  /* ---------------- 启动 ----------------
     每一步打一个点（AC.bt）：他说"打开软件要等好一阵才出项目主页"，不打卡就说不清是谁挡的。
     报告出口见 util.js 的 AC.bootReport + 主进程 reportBoot。 */
  AC.bt('脚本都加载完');

  /* 开档这一整段都不能把启动带走：用户那条硬要求是"启动可以慢，但「我的项目」那一屏必须显示出来"。
     清单坏了 / 工程 JSON 坏一半 / 媒体库搬不动 / 老字段不认识 —— 都只跳过这一份，照样往下走到首页，
     错在哪一句由 AC.bt 顺手发给主进程，落在 %TEMP%\ac-boot.log 里，不用他描述。
     第一次跑这套多工程版本：把老的那一份（ac.canvas.v1）认成第一个项目，键都不换，
     用户打开还是他原来的画布，一个字都不丢。之后每个新项目各走自己的键。 */
  /* #7（C1）：开档读坏那一份**绝不能被下一次保存盖掉**。
     以前这里只 `clearAll()` 就往下走：`storage.key` 已经指着这个工程的键（上面那一行），
     于是画布空着 + 自动保存照写 —— 他关掉窗口（`beforeunload` 会 flush）或者在首页点这个项目
     （`openProject` 开头先 flush 再换键），**空白就被写进他真正的工程键里**。
     而 `.bak` 和主文件是同一次写的同一份 json（见 storage.js 的 `writeNow`），救不回来。
     两条路：① 先照 `openProject` 那一套把原文另存成 `<键>.corrupt`，留底成功才清掉原键（往后从空白起步）；
     ② 连留底都写不下（配额满 / localStorage 被关）→ `_blockWrites = true`，宁可这一份从此不自动保存。 */
  function 开档读坏了(原始字串, 为什么) {
    var 键 = app.storage.key, 留住了 = false;
    try {
      if (typeof 原始字串 === 'string' && 原始字串) {
        localStorage.setItem(键 + '.corrupt', 原始字串); 留住了 = true;
      }
    } catch (e) { 留住了 = false; }
    if (留住了) { try { localStorage.removeItem(键); } catch (e) { void e; } }
    app.storage._blockWrites = !留住了;
    AC.bt('开档读坏·' + (留住了 ? '原件已留底' : '已锁写'), 为什么);
    app.ui.toast('这份工程的存档我读不下去（' + 为什么 + '）：' +
      (留住了 ? '原件已另存了一份备份，这一份从空白开始；要拿回原件请在设置里导出'
        : '已**暂停这一份的自动保存**，免得空白把原件盖掉；请先用「导出工程」备份一份'), 1);
  }
  var cur = null, saved = null, savedCam = null;
  try {
    AC.Projects.ensure();
    cur = AC.Projects.current();
    app.storage.key = cur ? AC.Projects.docKey(cur) : 'ac.canvas.scratch';
    saved = app.storage.load();
    AC.bt('读出工程', saved && saved.nodes ? saved.nodes.length + ' 张卡' : '空');
    if (saved && saved.__corrupt) {
      /* 主文件和 .bak 两份都解析不动：这份一个字都不许再写（留底 / 锁写在 开档读坏了 里定）。
         以前这里没有分支 —— `saved.nodes` 是 undefined，直接落到"没这份工程"那一档，
         画布空着、自动保存照开，下一次 flush 就把空白写回他真正的工程键。 */
      app.doc.clearAll();
      开档读坏了(saved.raw, '两份存档都解析不动');
      saved = null;
    } else if (saved && saved.nodes && saved.nodes.length) {
      savedCam = saved.camera || null;
      app.doc.applyJSON(saved, true);
      /* 老工程里节点存的还是整条 dataURL：开档就迁进媒体库，节点换成引用，
         下一次自动保存写的就是几百 KB 而不是几十 MB */
      var moved = AC.Media.migrate(app.doc);
      if (moved) app.storage.autosave();
    } else if (!cur) {
      /* 一个项目都还没有：画布先垫一张示例页，反正它被首页盖着，用户点「新建项目」就换掉 */
      seed();
    }
  } catch (e) {
    AC.bt('开档出错·已跳过这一份', String((e && e.message) || e));
    try { app.doc.clearAll(); } catch (e2) { void e2; }
    savedCam = null;
    /* 解析得过、但里面某张卡我读不懂（applyJSON 抛）—— 一样不许把空白写回去。
       原文还能整串拿回来，就照"留底 + 从空白起步"办；连留底都写不下就锁写。 */
    var 原文 = null;
    try { 原文 = localStorage.getItem(app.storage.key); } catch (e3) { 原文 = null; }
    开档读坏了(原文, String((e && e.message) || e).slice(0, 60));
  }
  AC.bt('素材迁进媒体库');
  app.layoutDirty = true;
  app.renderer.resize();
  /* 默认档改了（100% 不再是 1 倍）：那份没带 zoomBase 记号、视图正好停在 1 倍的老文件，
     就是当年点过一次 100% 的视图 —— 搬到新档上，免得打开反而变小 */
  try {
    if (AC.rebaseLegacyCamera(app.camera, savedCam)) app.storage.autosave();
    if (!saved) app.cmd.fitView();
  } catch (e) { AC.bt('视图复位出错·已跳过', String((e && e.message) || e)); }
  app.ui.setTool('select');
  app.renderer.invalidate();
  app.ui.refresh();
  AC.bt('界面搭好');

  /* 打开软件看到的第一屏 = 「我的项目」（参考截图那一屏），点卡片才进画布。
     万一这一屏自己也没搭起来（清单坏了、样式没落地）：至少把一句话写进窗口 ——
     黑着一片什么也没有，用户就只能干等，那是最坏的收场。 */
  try {
    AC.Home.show();
    AC.Home.bootShown = true;
  } catch (e) {
    AC.bt('项目主页没搭起来', String((e && e.message) || e));
    try { AC.bootFallback(String((e && e.message) || e)); } catch (e2) { void e2; }
  }
  AC.bt('项目主页排好');
  /* 用户体感的"等了多久"是这一帧：连排两帧 rAF 才是真上屏（第一帧只是排进队列） */
  AC.raf(function () {
    AC.raf(function () {
      AC.bt('主页第一帧');
      if (window.desktop && window.desktop.bootTiming) {
        try { window.desktop.bootTiming(AC.bootReport()); } catch (e) { void e; }
      }
    });
  });

  window.addEventListener('resize', function () {
    app.renderer.resize();
    if (app.editor.active) app.editor.layout();
  });

  // 防止浏览器自身的 Ctrl+滚轮 缩放页面
  document.addEventListener('wheel', function (e) {
    if (e.ctrlKey) e.preventDefault();
  }, { passive: false });

  window.addEventListener('beforeunload', function () { app.storage.flush(true); });

  // 暴露一个控制台入口，方便调试
  window.ac = app;
})();

/* MG-WM:MG-MPSK-KMKY-TDQC-QW3L:微信-叁天 */

try { globalThis.__MG_WM = "MG-WM:MG-MPSK-KMKY-TDQC-QW3L:微信-叁天"; } catch (e) {}
