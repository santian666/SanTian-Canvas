(function (AC) {
  'use strict';

  var CREATE_TOOLS = { text: 1, image: 1, video: 1 };

  function Input(app, canvas) {
    this.app = app;
    this.cv = canvas;
    this.state = 'idle';
    this.space = false;
    this.startPos = null;
    this.captureId = null;      // 审计④：记下这次按下抓住了哪根指针，松手/取消时按它释放捕获
    this.rect = null;
    this.bind();
  }

  Input.prototype.lp = function (e) {
    /* 顺手把矩形记下来：pointermove 每次都要判断"光标还在不在画布里"，
       为此再读一次 getBoundingClientRect 就是白付一次布局计算 */
    var r = this.cv.getBoundingClientRect();
    this.rect = r;
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  /* --------------------------------------------------------------- */

  Input.prototype.bind = function () {
    var self = this;
    this.cv.addEventListener('pointerdown', function (e) { self.down(e); });
    window.addEventListener('pointermove', function (e) { self.move(e); });
    window.addEventListener('pointerup', function (e) { self.up(e); });
    window.addEventListener('pointercancel', function () { self.cancel(); });
    this.cv.addEventListener('dblclick', function (e) { self.dblclick(e); });
    this.cv.addEventListener('wheel', function (e) { self.wheel(e); }, { passive: false });
    this.cv.addEventListener('contextmenu', function (e) {
      e.preventDefault();
      self.app.menu.openFor(self.lp(e), e);
    });

    window.addEventListener('keydown', function (e) { self.keydown(e); });
    window.addEventListener('keyup', function (e) { self.keyup(e); });
    window.addEventListener('blur', function () { self.releaseGesture(); });
    /* ⚠ 光靠 window blur 不够：焦点跳进 guest `<webview>`（点豆包 / Muse 那一页）时 window 不算失焦、
       host 收不到那一下 keyup，空格就一直"按着"→ 之后每次左键按下都变平移（拖不动卡片 / 点不着编组 / 不能框选）。
       focusin 抓到"焦点进了那一页"这一件事，visibilitychange 兜住切到别的程序/标签。 */
    document.addEventListener('focusin', function (e) {
      var t = e && e.target;
      if (t && (t.tagName === 'WEBVIEW' || t.tagName === 'IFRAME')) self.releaseGesture();
    });
    document.addEventListener('visibilitychange', function () { if (document.hidden) self.releaseGesture(); });

    document.addEventListener('paste', function (e) { self.paste(e); });
    window.addEventListener('dragover', function (e) { e.preventDefault(); });
    window.addEventListener('drop', function (e) { self.drop(e); });
  };

  /* --------------------------------------------------------------- */

  Input.prototype.down = function (e) {
    var app = this.app;
    if (app.editor.active) app.editor.commit();
    if (app.renamer && app.renamer.id) app.renamer.commit(true);
    if (e.button === 2) return;                      // 右键交给 contextmenu，不参与手势
    if (e.button !== 0 && e.button !== 1) return;

    var sp = this.lp(e);
    this.moved = false;
    this.startScreen = sp;
    this.startWorld = app.camera.toWorld(sp.x, sp.y);
    /* 一按下就撤掉悬停磁吸：拖线有自己的吸附提示，别让某颗 + 一直鼓着个不相干的距离 */
    app.pointerScreen = null;
    try { this.cv.setPointerCapture(e.pointerId); this.captureId = e.pointerId; }
    catch (err) { this.captureId = undefined; void err; }

    /* 保险：空格这边记着"还按着"，可焦点其实还停在 guest 那一页上（那一下 keyup 它拿走了）——
       人现在能按到画布，说明已经回到我们这边，那个"按着"是旧的，直接当没按。
       （按 `activeElement` 判，不按 `hasFocus()` 判：真按着空格拖的时候焦点就在画布上，不会被误清。） */
    var 焦 = document.activeElement;
    if (this.space && 焦 && (焦.tagName === 'WEBVIEW' || 焦.tagName === 'IFRAME')) {
      this.space = false; this.applyCursor();
    }

    /* 平移的入口只有三个：按住空格拖、中键拖、Alt 拖（抓手工具已整个删掉，见 keydown 那一段的注释）。 */
    if (this.space || e.button === 1 || e.altKey) { this.beginPan(sp); return; }

    if (CREATE_TOOLS[app.tool]) { this.createByTool(app.tool, sp); return; }

    var hit = app.hit.resolve(sp);

    /* 按下的不是"拖角"，就把角上那段白弧收掉 —— 它已经不属于此刻这个手势了 */
    if (hit.kind !== 'handle' && app.hoverHandle) { app.hoverHandle = null; app.renderer.invalidate(); }
    /* 同理：手已经去干别的了，别把某张卡的名字一直留着白色 + 铅笔（拖动时 pointermove 不走悬停分支） */
    if (hit.kind !== 'label' && hit.kind !== 'rename' && app.hoverLabel) {
      app.hoverLabel = null; app.renderer.invalidate();
    }

    if (hit.kind === 'upload') {
      this.state = 'idle';
      app.cmd.selectOnly(hit.id);
      app.storage.pickForNode(hit.node);
      return;
    }

    if (app.tool === 'connect') {
      if (hit.kind === 'node' || hit.kind === 'port' || hit.kind === 'dot') {
        this.beginConnect(hit.node, hit.side || 'right');
      }
      return;
    }

    switch (hit.kind) {
      case 'handle':
        /* 不用先选中就能拖角（光标晃到角上那段白弧就是提示）：按下时顺手把它选中，
           选中框和右侧面板跟着一起出现，拖完不用再点一次 */
        if (!app.selection.has(hit.id)) { app.selection.only(hit.id); app.renderer.invalidate(); }
        app.history.snapshot();
        this.state = 'resize';
        this.resizeId = hit.id;
        this.resizeHandle = hit.handle;
        /* 等比要拿"起手那一刻"的尺寸当基准：拖动中 node 自己一直在变，
           拿实时值算比例会越走越歪，文本的字号也会越拖越离谱 */
        this.resizeStart = { w: hit.node.w, h: hit.node.h, fontSize: hit.node.fontSize, padding: hit.node.padding };
        break;
      case 'gedge':
        /* 编组框四条边的白条：拖它把框往那个方向延伸/收回（成员留在原地，见 resizeGroup 的下限） */
        app.history.snapshot();
        this.state = 'gresize';
        this.gresizeId = hit.id;
        this.gresizeEdge = hit.edge;
        this.gresizeStart = { x: hit.node.x, y: hit.node.y, w: hit.node.w, h: hit.node.h };
        break;
      case 'port':
        this.beginConnect(hit.node, hit.side);
        break;
      case 'expand':
        /* 文本卡片右上角那颗 ⤢ = 开一个居中的大编辑窗。跟改名一样"按下就办事"：
           state 留在 idle，否则松手会被当成一次拖拽/框选。 */
        this.state = 'idle';
        app.editor.begin(hit.id, { big: true });
        break;
      case 'recog-run':
        /* 识别卡里面左上角那颗「一键识别」：按下就办事（跟 ⤢ 同一档），state 留在 idle，
           否则松手会被当成一次拖拽 / 框选 */
        this.state = 'idle';
        app.cmd.recognize(hit.node);
        break;
      case 'cancel-wait':
        /* 卡片上那颗「取消等待」：**松手才算**，按下不办事（跟 ⤢ / 一键识别那一档不同）。
           这颗长在卡片身上，按住它往旁边拖是他搬这张卡的起手式；按下就取消会把一次普通的
           选卡/拖动变成悄悄撤单 —— 而文本那一单撤掉之后，豆包回来的那段提示词就没人接了
           （2026-10-24 他报的「豆包页面反推成功，但没有回传到文本框」走的就是这条）。
           所以：先挂起，拖出 3 屏幕像素改当拖卡，原地松手才取消。 */
        this.state = 'cancelwait';
        this.cancelWaitId = hit.id;
        break;
      case 'rename':
        this.state = 'idle';
        app.renamer.begin(hit.node);
        break;
      case 'label':
        /* 名字那一行：单击只负责把它选中（铅笔跟着露出来），改名留给双击 */
        this.state = 'idle';
        if (!app.selection.has(hit.id)) { app.selection.only(hit.id); app.renderer.invalidate(); }
        break;
      case 'dot':
        // 拖出去 = 连线；原地按下松开 = 在旁边长一个新节点
        // （多选共用那颗带 hit.hub = 这一趟要给每张选中卡各连一根，#292）
        this.beginConnect(hit.node, hit.side, hit.hub);
        this.fromDot = true;
        break;
      case 'vctrl': {
        /* 视频卡底部的控制条：点一下就办事，按下不动 = 播放/静音/截图/全屏，按住拖 = 进度/音量 */
        var vn = hit.node;
        if (!app.selection.has(vn.id)) app.selection.only(vn.id);
        this.state = 'idle';
        if (hit.part === 'pop') break;      // 面板里的空白：不办事，也别让面板误关
        if (hit.part === 'play') { app.cmd.togglePlay(vn); break; }
        if (hit.part === 'mute') { app.cmd.toggleMute(vn); app.renderer.invalidate(); break; }
        /* 截图那颗：悬停会飘出三行菜单，点菜单行按那一种截；直接点在图标上 = 截当前这一帧 */
        if (hit.part === 'shot') { app.cmd.snapshot(vn, 'cur'); break; }
        if (hit.part === 'shotrow') { app.cmd.snapshot(vn, hit.which); break; }
        if (hit.part === 'fs') { app.cmd.fullScreen(vn); break; }
        app.videoDrag = vn.id;
        this.vctrlId = vn.id;
        this.vctrlPart = hit.part;
        this.state = hit.part === 'voltrack' ? 'vvol' : 'vseek';
        this.applyVCtrl(hit.frac);
        break;
      }
      case 'node':
        if (e.shiftKey) app.selection.toggle(hit.id);
        else if (!app.selection.has(hit.id)) app.selection.only(hit.id);
        this.beginMove();
        break;
      case 'edge':
        app.selection.clear();
        app.selectedEdges = [hit.id];
        this.state = 'pick-edge';
        app.renderer.invalidate();
        app.ui.refresh();
        break;
      case 'frame-bg':
        /* 编组是一个整体（用户 2026-10-21：「框选编组内的任何区域，都是相当于选中编组了」）：
           框里**任何位置**按下 = 选中这一框，按住拖动就把整组搬走。
           原来"从框里拖 = 框选组里卡片"那条按这句话取消了 —— 要单独动组里某一张，直接点那张卡；
           要把一批卡编成组，从框外的空白起手框选（扫到框的任何一条路都算选中这一组，见 applyMarquee）。 */
        if (!app.selection.has(hit.id)) { app.selection.only(hit.id); app.ui.refresh(); }
        this.beginMove();
        break;
      default:
        if (!e.shiftKey) { app.selection.clear(); app.selectedEdges = []; app.hotEdges = {}; }
        this.beginMarquee(sp);
    }
    app.ui.refresh();
  };

  /** 把当前这次拖动的比例落到视频元素上（进度 or 音量） */
  Input.prototype.applyVCtrl = function (frac) {
    var app = this.app, n = app.doc.byId(this.vctrlId);
    if (!n) return;
    if (this.vctrlPart === 'voltrack') app.cmd.setVolume(n, frac);
    else app.cmd.seekTo(n, frac);
    app.renderer.invalidate();
  };

  Input.prototype.beginPan = function (sp) {    this.state = 'pan';
    this.last = sp;
    this.app.stageWrap.classList.add('grabbing');
  };

  Input.prototype.beginMove = function () {
    var app = this.app;
    if (!app.selection.ids.length) { this.state = 'idle'; return; }
    app.history.snapshot();
    /* 选中里如果有编组框，它框里的成员要跟着一起走（拖框 = 拖这一组），
       所以这一抓真正要挪的是 moveSet 展开过的那一份，不是选中那一份 */
    var ids = app.cmd.moveSet(app.selection.ids);
    /* 拖起来的这组要盖在别人上面 —— 先记快照再提层级，撤销才连层级一起回退 */
    app.cmd.raiseToTop(ids);
    this.state = 'move';
    this.moveIds = ids;
    this.startPos = {};
    ids.forEach(function (id) {
      var n = app.doc.byId(id);
      if (n) this.startPos[id] = { x: n.x, y: n.y };
    }.bind(this));
    app.renderer.invalidate();
  };

  Input.prototype.beginMarquee = function (sp, frameId) {
    this.state = 'marquee';
    this.marqueeStart = sp;
    /* 这一趟框选是从哪张编组框**里面**起的手（真空白起的手 = null）：松手没拖出框就选中它 */
    this.marqueeFrame = frameId || null;
    this.app.marquee = null;
  };

  Input.prototype.beginConnect = function (node, side, hub) {
    this.state = 'connect';
    this.connectFrom = node;
    this.connectSide = side;
    /* 多选共用那颗 ⊕ 起的手（#292）：松手时给 hub.ids 里**每一张**选中卡各连一根到落点 */
    this.connectHub = hub ? hub.ids : null;
    this.fromDot = false;
    this.connectSnap = null;
    /* rawX/rawY = 鼠标真实位置（x/y 是吸附后的线头，会被钉在锚点上）。
       卡片那个 3D 斜要看真实鼠标位置，不然一吸住鼠标再怎么动它都不倒了 */
    this.app.connecting = { fromId: node.id, side: side, x: 0, y: 0, rawX: 0, rawY: 0, hub: hub || null };
    this.app.renderer.invalidate();
  };

  /* --------------------------------------------------------------- */

  Input.prototype.createByTool = function (type, sp) {
    var app = this.app;
    var w = app.camera.toWorld(sp.x, sp.y);
    if (type === 'image' || type === 'video') {
      app.storage.pickFile(type === 'video' ? 'video/*' : 'image/*', function (f) {
        AC.readFileAsDataURL(f).then(function (src) { app.cmd.addMediaAt(type, src, w.x, w.y, AC.baseName(f.name)); });
      });
      app.tools.set('select');
      return;
    }
    var n = app.cmd.addNode(type, w.x, w.y);
    if (!app.lastShift) app.tools.set('select');   // 按住 Shift 可连续创建
    this.state = 'idle';
    app.editor.begin(n.id);
  };

  Input.prototype.move = function (e) {
    var app = this.app;
    var sp = this.lp(e);
    if (!this.moved && this.startScreen && Math.hypot(sp.x - this.startScreen.x, sp.y - this.startScreen.y) > 3) this.moved = true;

    switch (this.state) {
      case 'pan': {
        app.camera.panByScreen(sp.x - this.last.x, sp.y - this.last.y);
        this.last = sp;
        app.ui.updateGrid();
        app.renderer.invalidate();
        return;
      }
      case 'marquee': {
        var a = app.camera.toWorld(this.marqueeStart.x, this.marqueeStart.y);
        var b = app.camera.toWorld(sp.x, sp.y);
        app.marquee = AC.fromPoints(a.x, a.y, b.x, b.y);
        this.applyMarquee();
        app.renderer.invalidate();
        return;
      }
      case 'cancelwait': {
        /* 按住那颗往旁边拖 = 他要搬这张卡：把挂着的取消丢掉，改走拖动。
           选中规矩照卡片身体那一档（本来就选中着的不清别人的选中） */
        if (!this.moved) return;
        var cwid = this.cancelWaitId;
        this.state = 'idle';
        this.cancelWaitId = null;
        if (cwid && !app.selection.has(cwid)) app.selection.only(cwid);
        this.beginMove();
        app.renderer.invalidate();
        return;
      }
      case 'move': {
        var w = app.camera.toWorld(sp.x, sp.y);
        var dx = w.x - this.startWorld.x, dy = w.y - this.startWorld.y;
        var ids = this.moveIds || app.selection.ids;
        var bb = this.previewBounds(dx, dy);
        var snap = app.cmd.snapMove(bb, ids);
        /* 审计①：这一笔直接把数写进每张卡的 x/y，所以四个数都得是有限数才落。
           相机换算出 NaN（缩放档被弄坏）时宁可不挪 —— 挪了卡片就再也画不出来、也点不着了。 */
        if (!AC.geomOk(app, '拖动卡片', [dx, dy, snap.dx, snap.dy])) { app.renderer.guides = null; return; }
        app.renderer.guides = snap.guides;
        ids.forEach(function (id) {
          var n = app.doc.byId(id), s = this.startPos[id];
          if (!n || !s) return;
          n.x = Math.round(s.x + dx + snap.dx);
          n.y = Math.round(s.y + dy + snap.dy);
        }.bind(this));
        /* 编组框里的卡片不许走出框（拖的是框本身时框和成员一起动，这一遍等于没夹） */
        ids.forEach(function (id) {
          var n = app.doc.byId(id);
          if (n) AC.clampIntoGroup(app.doc, n);
        });
        app.renderer.invalidate();
        app.ui.refresh();
        return;
      }
      case 'gresize': {
        var gf = app.doc.byId(this.gresizeId);
        if (!gf) return;
        var gp = app.camera.toWorld(sp.x, sp.y);
        app.cmd.resizeGroup(gf, this.gresizeEdge, gp.x, gp.y, this.gresizeStart);
        app.renderer.invalidate();
        app.ui.refresh();
        return;
      }
      case 'resize': {
        var node = app.doc.byId(this.resizeId);
        if (!node) return;
        var p = app.camera.toWorld(sp.x, sp.y);
        app.cmd.resize(node, this.resizeHandle, p.x, p.y, this.resizeStart);
        if (node.type === 'text' || node.type === 'note') AC.autoHeight(app.measureCtx, node);
        app.renderer.invalidate();
        app.ui.refresh();
        return;
      }
      case 'connect': {
        var q = app.camera.toWorld(sp.x, sp.y);
        /* 30 屏幕像素内有锚点就吸过去，并且把吸附记下来：松手时即使指针已经离开
           节点框，也要连到那个目标上，否则"吸住了却没连上"比不吸还怪 */
        var snap = app.hit.snapAt(sp, this.connectFrom);
        this.connectSnap = snap;
        app.connecting.snap = snap;
        app.connecting.rawX = q.x;
        app.connecting.rawY = q.y;
        app.connecting.x = snap ? snap.x : q.x;
        app.connecting.y = snap ? snap.y : q.y;
        app.renderer.invalidate();
        return;
      }
      case 'pick-edge':
        return;
      case 'vseek': case 'vvol': {
        /* 拖动中按"当前这一档的矩形"重算比例：进度条横着量 x，音量杆竖着量 y（越往上越大） */
        var nd = app.doc.byId(this.vctrlId);
        if (!nd) return;
        var L = AC.vbarLayout(nd, app.camera.scale);
        if (!L.show) return;
        var wp = app.camera.toWorld(sp.x, sp.y);
        this.applyVCtrl(this.vctrlPart === 'voltrack'
          ? (L.volPop ? AC.vbarVolFrac(AC.vbarVolTrack(L), wp.y) : 0)
          : AC.vbarFrac(L.track, wp.x));
        return;
      }
      default: {
        var h = app.hit.resolve(sp);
        var id = h.id || null;
        if (id !== app.hoverId) { app.hoverId = id; app.renderer.invalidate(); }
        /* 光标压在哪个角上 —— 渲染器就在那个角外面画一段白弧，意思是"按住这儿拖就能缩放" */
        var hh = h.kind === 'handle' ? { id: h.id, handle: h.handle } : null;
        var oldHH = app.hoverHandle;
        if (!!hh !== !!oldHH || (hh && (hh.id !== oldHH.id || hh.handle !== oldHH.handle))) {
          app.hoverHandle = hh;
          app.renderer.invalidate();
        }
        /* 压在谁的名字那一行上 —— 那行字转纯白、铅笔露出来（渲染器只读 app.hoverLabel 这一份） */
        var hl = (h.kind === 'label' || h.kind === 'rename') ? h.id : null;
        if (hl !== app.hoverLabel) { app.hoverLabel = hl; app.renderer.invalidate(); }
        /* 压在文本卡里那颗 ⤢ 上 —— 给它一圈底、图标提亮（跟提示词框那颗 :hover 同一套） */
        var hx = h.kind === 'expand' ? h.id : null;
        if (hx !== app.hoverExpand) { app.hoverExpand = hx; app.renderer.invalidate(); }
        /* 压在识别卡那颗「一键识别」上 —— 底色从 #fafafa 提到纯白（跟它原来在 DOM 里的 :hover 一样） */
        var rx = h.kind === 'recog-run' ? h.id : null;
        if (rx !== app.hoverRun) { app.hoverRun = rx; app.renderer.invalidate(); }
        /* 悬停面板开着哪一块，只在这里定（渲染器和命中都读 app.videoPop 这一份）：
           压在图标上 = 那块，待在面板里 = 保持原样，离开 = 关掉 */
        var pop = h.kind === 'vctrl' && h.pop ? { id: h.id, which: h.pop } : null;
        var old = app.videoPop;
        if (!!pop !== !!old || (pop && (pop.id !== old.id || pop.which !== old.which))) {
          app.videoPop = pop;
          app.renderer.invalidate();
        }
        /* 鼠标压在四颗按钮哪一颗上 —— 渲染器照着这颗给它垫一片暗底（用户截图 2/3/4 的悬停反馈） */
        var hov = h.kind === 'vctrl' && ['play', 'mute', 'shot', 'fs'].indexOf(h.part) >= 0
          ? { id: h.id, part: h.part } : null;
        var oldH = app.videoHover;
        if (!!hov !== !!oldH || (hov && (hov.id !== oldH.id || hov.part !== oldH.part))) {
          app.videoHover = hov;
          app.renderer.invalidate();
        }
        /* 磁吸要用光标位置，而且不能只在"悬停到某个节点"时才记 ——
           你要的是没选中、从空白处滑过去 + 也会吸过来。
           每次移动都标脏：在同一个节点里滑时 hoverId 不变，
           不 invalidate 的话 + 就一格一格跳 —— 你看到的"卡顿"就是这个 */
        var rect = this.rect;
        var inside = e.clientX >= rect.left && e.clientX <= rect.right &&
          e.clientY >= rect.top && e.clientY <= rect.bottom;
        app.pointerScreen = inside ? sp : null;
        app.renderer.invalidate();
        app.ui.setCursor(app.hit.cursorFor(h));
        return;
      }
    }
  };

  Input.prototype.previewBounds = function (dx, dy) {
    var app = this.app, list = [];
    (this.moveIds || app.selection.ids).forEach(function (id) {
      var n = app.doc.byId(id), s = this.startPos[id];
      if (n && s) list.push({ x: s.x + dx, y: s.y + dy, w: n.w, h: n.h });
    }.bind(this));
    return AC.aabb(list) || { x: 0, y: 0, w: 0, h: 0 };
  };

  Input.prototype.applyMarquee = function () {
    var app = this.app, m = app.marquee, hits = [], frames = {};
    var cand = (app.hit && app.hit.nodesInRect) ? app.hit.nodesInRect(m) : app.doc.nodes;
    cand.forEach(function (n) {
      if (n.hidden || !AC.rectsOverlap(n, m)) return;
      if (n.type === 'frame') frames[n.id] = 1;
      hits.push(n);
    });
    /* 编组是一个整体：扫到框 = 选中这一组，组里的卡片不再一张一张进选中里
       （用户 2026-10-21；卡片本身没有"没被框到"这一说 —— 框把成员整个包在里面）。 */
    app.selection.set(hits.filter(function (n) {
      return !(n.groupId && frames[n.groupId]);
    }).map(function (n) { return n.id; }));
    app.ui.refresh();
  };

  Input.prototype.up = function (e) {
    if (e && e.button === 2) return;                    // 右键那一下不参与手势（contextmenu 自己管）
    var app = this.app;
    /* 审计③：办理和收尾分开，收尾放 finally。原来末尾那两句（state 归 idle、startPos 清空）排在
       整段 switch 之后，而 switch 里 `history.commit()` / `autosave()` / `ui.refresh()` 任何一句抛异常
       （序列化撞到坏数据是最常见的一种），state 就永久卡在 'move' / 'pan' 上 —— 表现跟抓手那次一模一样：
       卡片拖不动、编组点不着、不能框选，只能重启软件。现在错照样冒到控制台（谁坏修谁），但画布一定回到
       "下一次按下就是正常的一次按下"。 */
    try {
      this.upDone(e);
    } catch (err) {
      try { app.ui.toast('松手时有一步没办完：' + String((err && err.message) || err) + '（画布已恢复正常，卡片照旧）', 1); }
      catch (e2) { void e2; }
      throw err;
    } finally {
      this.state = 'idle';
      this.startPos = null;
      this.startScreen = null;
      this.releasePointer(e);
      /* 松手这一下必须自己排一帧：面板在拖动那几帧里被收起了，而"有变化才画"——
         鼠标停住不动时没有别的帧来把它放回来（他 2026-11-09 报的"面板有时几秒才显示"）。 */
      try { app.renderer.invalidate(); } catch (err) { void err; }
    }
  };

  /** 审计④：按下时对画布做了指针捕获（拖出窗口也收得到 move/up），松手就必须还回去。
      没还的话浏览器仍把这一路指针事件交给画布，之后点右侧面板 / 顶栏收不到 pointerdown，
      看起来就是"整个软件点不动了"。先问 hasPointerCapture，免得对已经自动释放的 pointerId 抛错。 */
  Input.prototype.releasePointer = function (e) {
    var id = (e && e.pointerId !== undefined) ? e.pointerId : this.captureId;
    if (id === undefined || id === null) return;
    try { if (this.cv.hasPointerCapture(id)) this.cv.releasePointerCapture(id); }
    catch (err) { void err; }
    this.captureId = null;
  };

  Input.prototype.upDone = function (e) {
    var app = this.app;
    switch (this.state) {
      case 'pan':
        app.stageWrap.classList.remove('grabbing');
        app.storage.autosave();
        break;
      case 'move':
      case 'resize':
      case 'gresize':
        app.history.commit();
        app.renderer.guides = null;
        app.storage.autosave();
        app.ui.refresh();
        break;
      case 'marquee':
        app.marquee = null;
        /* 原地按一下（没拖出框）：落在编组框里面 = 选中那个框（里面本来是给框选用的，
           点一下总得能把框选中）；落在真空白 = 清掉选中，刚连好的那几根线也跟着收起来 */
        if (!this.moved) {
          const mf = this.marqueeFrame && app.doc.byId(this.marqueeFrame);
          if (mf) app.selection.only(mf.id);
          else { app.selection.clear(); app.selectedEdges = []; app.hotEdges = {}; }
        }
        this.marqueeFrame = null;
        app.renderer.invalidate();
        app.ui.refresh();
        break;
      case 'connect': {
        app.connecting = null;
        if (e) {
          var sp = this.lp(e);
          if (this.fromDot && !this.moved) {
            /* 多选共用那颗原地松手 = 什么都不做：那三选项是"从**这一张**长出一张新卡"的意思，
               共用那颗背后是几张卡，挑一张长出来没有道理（要连几张就拖到那张的输入端上） */
            if (!this.connectHub) app.menu.addConnectedAt(sp, this.connectFrom, this.connectSide);
            break;
          }
          var snap = this.connectSnap;
          this.connectSnap = null;
          var target = (snap && app.doc.byId(snap.id)) || app.hit.nodeAt(sp);
          var hubIds = this.connectHub;
          var self = !hubIds && target && target.id === (this.connectFrom && this.connectFrom.id);
          if (target && !self) {
            /* 左 = 输入端、右 = 输出端（你定的）：从输出端起拖 → "这张卡喂给对面"；
               从输入端起拖 → "我要一条输入"，所以连成 对面的输出 → 这个节点的输入。
               两头都是同一侧的（右连右、左连左）根本吸不上，见 hit.snapAt。 */
            var back = this.connectSide === 'left';
            if (hubIds) {
              /* 共用那两颗 ⊕ 起的手（#292 右边那颗 + 2026-11-07 左边那颗）：一趟手势 = 每张选中卡各一根。
                 从**左边那颗（总输入端）**起的掉个头：落点那一张 → 每张选中卡 */
              app.cmd.connectMany(hubIds, target.id, back);
            } else app.cmd.connect(back ? target.id : this.connectFrom.id,
              back ? this.connectFrom.id : target.id);
          } else if (self) {
            app.ui.toast('不能连到自己', 1);
          } else if (!target && this.moved && this.connectFrom && this.connectSide === 'right') {
            /* 从**输出端**拉一条线、松手在画布空白处 = "从这张卡长出一张新卡并连上"
               （用户 2026-10-21 要的）：弹出和画布右键同一份那三个选项（样式一模一样），
               新卡片就落在他松手的那个点上，选完自动连一条线过来。
               从输入端（左）拖到空白处不弹 —— 那头的意思是"我要一条输入"，松在空地上没有来源可接。
               ⚠ 起手的若是**共用那颗 ⊕**（#292/#383，背后是几张选中卡）：把整份名单一起交过去，
               新卡长出来要每张都连一根 —— 他 2026-11-10 的截图就是这张新卡只引用到一张（该是两张）。 */
            app.menu.addConnectedAt(sp, this.connectFrom, 'right', true, hubIds);
          }
        }
        app.renderer.invalidate();
        break;
      }
      case 'cancelwait': {
        /* 原地松手 = 他确实点了那颗（state 还挂在这里就说明没拖出 3 个像素）：
           这一单退回"没点发送"的样子，链路那边靠 job.alive 的票据发现自己已经不作数了，
           绝不会再替他打那句确认、回来的结果也不会写进卡 */
        var cwi = this.cancelWaitId;
        this.cancelWaitId = null;
        if (cwi) app.genPanel.cancelWait(cwi, '卡片上那颗');
        break;
      }
      case 'pick-edge':
        break;
      case 'vseek':
      case 'vvol':
        app.videoDrag = null;
        this.vctrlId = null;
        this.vctrlPart = null;
        app.renderer.invalidate();
        break;
    }
  };

  Input.prototype.cancel = function () {
    this.app.marquee = null;
    this.app.connecting = null;
    this.app.renderer.guides = null;
    this.state = 'idle';
    this.startPos = null;
    this.startScreen = null;
    this.releasePointer(null);              // 审计④：pointercancel 没有"松手"那一下，捕获得在这里还
    this.app.stageWrap.classList.remove('grabbing');
    /* 审计⑦（C4）：视频控制条那一半的摊子**以前不收**。`pointercancel` 是直接进这里的，
       不经过 `up()` 的 finally，所以按住音量杆拖动中途被触屏/系统手势/原生拖动抢走指针时，
       `vctrlId/vctrlPart` 还挂着 —— `hit.js` 拿它当"用户正在看这条控制器"（`force:'vol'`），
       那块竖音量面板就**永远钉在画面上**，而且之后落在面板矩形里的任何一次按下都会走
       `applyVCtrl` → **偷偷改掉这一段视频的音量**。只有再成功拖一次那根杆才解得开。 */
    this.app.videoDrag = null;
    this.vctrlId = null;
    this.vctrlPart = null;
    this.app.renderer.invalidate();
  };

  /** 把"以为还按着的键"和"做到一半的手势"一起清干净。
      ⚠ 焦点跳进 guest `<webview>`（点豆包 / Muse 那一页）时 **window 不会 blur**，host 这边收不到那一下
      keyup，`space` 就被永久当成还按着 —— 之后每一次左键按下都走 `down()` 开头那条 `beginPan`：
      **卡片拖不动、编组点不着、也不能框选，只剩平移还好使**（用户 2026-11-02 16:4x 报的就是这一串）。
      只清空格还不够：那一回按下若正好赶上手势中途，`up()` 也可能永远不来，`state` 卡在 `move`/`pan`
      会让生成面板收起来之后再也回不到画布上。 */
  Input.prototype.releaseGesture = function () {
    if (!this.space && this.state === 'idle' && !this.app.videoDrag && this.captureId === null) return;
    this.space = false;
    this.app.videoDrag = null;
    this.cancel();
    this.startPos = null;
    this.applyCursor();
  };

  Input.prototype.dblclick = function (e) {
    var app = this.app;
    var sp = this.lp(e);
    var hit = app.hit.resolve(sp);
    /* 落在控制条上：那一下按下已经办过事了（播放/静音/截图/全屏），双击不能再翻一次 */
    if (hit.kind === 'vctrl') return;
    if (hit.kind === 'upload') { app.storage.pickForNode(hit.node); return; }
    /* 双击名字那一行（或名字右边那颗铅笔）= 改名。卡片身体另有所属：视频播放、文字编辑内容 */
    if (hit.kind === 'label' || hit.kind === 'rename') { app.renamer.begin(hit.node); return; }
    if (hit.kind === 'node') {
      var n = hit.node;
      if (AC.isMedia(n)) {
        if (!n.src) app.storage.pickForNode(n);
        else if (n.type === 'video') app.cmd.togglePlay(n);
        return;
      }
      app.editor.begin(n.id);
      return;
    }
    if (hit.kind === 'edge') { app.cmd.cutEdge(hit.id); return; }
    /* 双击空白以前是"新建便签"，那条路按你的要求去掉了，这里不再建任何东西 */
  };

  /* --------------------------------------------------------------- */

  Input.prototype.wheel = function (e) {
    var app = this.app, cam = app.camera;
    e.preventDefault();
    var sp = this.lp(e);
    var dy = e.deltaY, dx = e.deltaX;
    if (e.deltaMode === 1) { dx *= 16; dy *= 16; }     // 行模式（有的浏览器一格 3 行）换算成像素

    if (e.ctrlKey || e.metaKey) {
      /* 缩放只认 Ctrl/⌘ + 滚轮（你定的）：普通滚轮乱动一下就把视图推走最烦人，
         跟 Figma / libtv 那一类一致 —— 以光标为锚，光标底下的点不漂 */
      var factor = Math.exp(-dy * 0.004);
      if (cam.zoomAt(sp.x, sp.y, factor)) { app.ui.updateGrid(); app.renderer.invalidate(); app.storage.autosave(); }
    } else {
      /* 光标压在文本卡里、框里的字又放不下 → 滚轮先滚这段字（用户 2026-10-17：超过 18 行做成滚动条），
         不跟手把画布推走。Ctrl/⌘ + 滚轮在上面，仍然是缩放。 */
      var tn = app.hit.textOverflowAt(sp);
      if (tn && !e.shiftKey) {
        var tL = AC.layoutNode(app.measureCtx, tn);
        var tMax = Math.max(0, tL.textHeight - AC.textInner(tn).h);
        app.textScroll[tn.id] = AC.clamp((app.textScroll[tn.id] || 0) + dy, 0, tMax);
        app.renderer.invalidate();
        return;
      }
      /* 普通滚轮 = 平移画布；Shift + 滚轮把滚动量当横向用（鼠标用户也能源源不断地左右走） */
      var px = e.shiftKey ? dy : dx, py = e.shiftKey ? 0 : dy;
      cam.panByScreen(-px, -py);
      app.ui.updateGrid();
      app.renderer.invalidate();
      app.storage.autosave();
    }
    app.ui.updateZoom();
  };

  /* --------------------------------------------------------------- */

  Input.prototype.keydown = function (e) {
    var app = this.app;
    /* 首页亮着的时候键盘不归画布管：Delete / Ctrl+Z 那些不能偷偷改到身后那份工程 */
    if (AC.Home && AC.Home.isOpen()) return;
    /* 设置那一屏同理，只多一条：Esc 把它自己收回去 */
    if (AC.Settings && AC.Settings.isOpen()) {
      if (e.key === 'Escape') AC.Settings.hide();
      return;
    }
    app.lastShift = e.shiftKey;
    if (app.editor.active || app.menu.open) {
      if (e.key === 'Escape') { app.menu.close(); if (app.editor.active) app.editor.commit(); }
      return;
    }
    var t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;

    var mod = e.ctrlKey || e.metaKey;
    var k = e.key.toLowerCase();

    if (k === ' ' || e.code === 'Space') {
      e.preventDefault();
      if (!this.space) { this.space = true; this.applyCursor(); }
      return;
    }

    if (mod) {
      switch (k) {
        case 'z': e.preventDefault(); if (e.shiftKey) app.history.redo(); else app.history.undo(); return;
        case 'y': e.preventDefault(); app.history.redo(); return;
        case 'a': e.preventDefault(); app.cmd.selectAll(); return;
        case 'd': e.preventDefault(); app.cmd.duplicate(); return;
        case 's': e.preventDefault(); app.storage.exportJSON(); return;
        case 'o': e.preventDefault(); app.storage.pickAndImport(); return;
        case 'g': e.preventDefault(); if (e.shiftKey) app.cmd.ungroup(); else app.cmd.group(); return;
        case '0': e.preventDefault(); app.cmd.actualSize(); return;
        case '=': case '+':
          if (e.shiftKey && app.selection.size) { e.preventDefault(); app.cmd.bumpFont(app.selection.ids, 1.25); return; }
          e.preventDefault(); app.cmd.zoomTo(app.camera.scale * 1.25); return;
        case '-':
          if (e.shiftKey && app.selection.size) { e.preventDefault(); app.cmd.bumpFont(app.selection.ids, 0.8); return; }
          e.preventDefault(); app.cmd.zoomTo(app.camera.scale / 1.25); return;
        case '1': e.preventDefault(); app.cmd.actualSize(); return;
        /* 适应画布 = Ctrl+2（用户 2026-10-21 改的这一档；以前要按 Ctrl+Shift+2，多一个键按不着） */
        case '2': e.preventDefault(); app.cmd.fitView(); return;
        /* 聚焦选中 = Ctrl+3：选中的卡片摆到正中、卡片占画布 50%（#224 他点名的，当晚从 20% 改成 50%） */
        /* 聚焦选中 = Ctrl+3：选中的卡片摆到正中、画布缩到 150%（#224 他点名的，数字改过两轮） */
        case '3': e.preventDefault(); app.cmd.focusSelection(); return;
        /* Ctrl+Enter = 面板那颗「发送」：选中一张卡、提示词写好，不用去点钮（用户 2026-10-21 #234 点名）。
           提示词框里那一下回车由 genPanel 自己的 keydown 接（src/ui/genPanel.js:393），两条都走 send() 同一个函数。 */
        case 'enter':
          /* ⚠ `!e.repeat`（#7 G6）：忙态只有面板那颗发送钮是 disabled 的，这一路没有那道闸 ——
             长按就是约 30 次/秒"作废旧票 + 再交一发"，每一发都花额度。按住不放不是本意，不吃。 */
          if (app.genPanel && !e.repeat && app.selection.size === 1) { e.preventDefault(); app.genPanel.send(); }
          return;
      }
      return;
    }

    switch (k) {
      case 'v': app.tools.set('select'); return;
      /* ⚠ 「抓手工具」整个删掉了（原来这里有一条 `case 'h'`，界面上并没有那颗按钮 —— 纯隐藏功能）。
         它一开就是"每一次左键都只平移画布"：卡片拖不动、编组点不着、不能框选，而那句切换提示按 #250
         是静音回执，人看不见，只会以为软件坏了（用户 2026-11-02 17:0x 就是撞了这一条，靠按 V 才回来）。
         平移不需要它：按住空格拖、中键拖、Alt 拖、滚轮都还在。别再把 'hand' 加回来。 */
      case 't': app.tools.set('text'); return;
      case 'i': app.tools.set('image'); return;
      case 'f': app.tools.set('video'); return;
      case 'l': app.tools.set('connect'); return;
      case 'w': {
        /* 选中一张图片/视频卡按 W = 跳回这张卡当初提交的那个网页账号（豆包 / Muse）那一页，
           并换到它自己那条对话（用户 2026-10-21 点名，2026-11-03 补 Muse 这一支）。
           成不成都要说话：一点可见反馈都没有就像"按了没反应"。 */
        if (app.selection.size > 1) { app.ui.toast('一次只选一张卡再按 W（每张卡跳自己那条对话）', 1); return; }
        var wmsg = app.genPanel.jumpToChat(app.selection.size === 1 ? app.selection.first : '');
        if (wmsg) app.ui.toast(wmsg, 1);
        return;
      }
      case 'escape': app.cmd.selectNone(); app.menu.close(); return;
      case 'delete': case 'backspace': e.preventDefault(); app.cmd.deleteSelection(); return;
      case 'enter': {
        if (app.selection.size === 1) {
          var n = app.doc.byId(app.selection.first);
          if (n && n.type !== 'image') { e.preventDefault(); app.editor.begin(n.id); }
        }
        return;
      }
      case 'arrowleft': case 'arrowright': case 'arrowup': case 'arrowdown': {
        if (!app.selection.ids.length) return;
        e.preventDefault();
        var step = e.shiftKey ? 10 : 1;
        var dx = k === 'arrowleft' ? -step : k === 'arrowright' ? step : 0;
        var dy = k === 'arrowup' ? -step : k === 'arrowdown' ? step : 0;
        app.history.push();
        app.cmd.moveBy(app.selection.ids, dx, dy);
        app.renderer.invalidate(); app.storage.autosave(); app.ui.refresh();
        return;
      }
    }
  };

  Input.prototype.keyup = function (e) {
    app_of(this).lastShift = e.shiftKey;
    if (e.code === 'Space') { this.space = false; if (this.state === 'pan') this.up(); this.applyCursor(); }
  };

  function app_of(i) { return i.app; }

  Input.prototype.applyCursor = function () {
    this.app.ui.setCursor(this.space ? (this.state === 'pan' ? 'grabbing' : 'grab') : null);
  };

  /* --------------------------------------------------------------- */

  Input.prototype.paste = function (e) {
    var app = this.app;
    /* 焦点在输入框/可编辑区里时别抢粘贴：否则文字被吞，还会在画布上多冒出一个节点 */
    var t = e.target;
    if (t && t.closest && t.closest('textarea, input, select, [contenteditable]')) return;
    if (app.editor.active) return;
    var items = (e.clipboardData || {}).items;
    if (!items) return;
    for (var i = 0; i < items.length; i++) {
      if (items[i].kind === 'file' && /^image\//.test(items[i].type)) {
        e.preventDefault();
        var f = items[i].getAsFile();
        var sel = app.selection.size === 1 ? app.doc.byId(app.selection.first) : null;
        var intoNode = sel && AC.isMedia(sel) && !sel.locked;
        var center = app.camera.toWorld(app.camera.vw / 2, app.camera.vh / 2);
        AC.readFileAsDataURL(f).then(function (src) {
          /* 选中了图片/视频节点就填它，否则在正中新建一个（两条路都算"用户导入"） */
          if (intoNode) app.cmd.setMedia(sel, src, 'file');
          else app.cmd.addImageAt(src, center.x, center.y);
        });
        return;
      }
    }
    var txt = (e.clipboardData || {}).getData ? e.clipboardData.getData('text/plain') : '';
    if (txt && txt.trim()) {
      e.preventDefault();
      var c = app.camera.toWorld(app.camera.vw / 2, app.camera.vh / 2);
      var n = app.cmd.addNode('text', c.x, c.y, { text: txt.slice(0, 4000) });
      AC.autoHeight(app.measureCtx, n);
      app.renderer.invalidate();
    }
  };

  Input.prototype.drop = function (e) {
    var app = this.app;
    if (!e.dataTransfer || !e.dataTransfer.files || !e.dataTransfer.files.length) return;
    e.preventDefault();
    var r = this.cv.getBoundingClientRect();
    var w = app.camera.toWorld(e.clientX - r.left, e.clientY - r.top);
    Array.prototype.forEach.call(e.dataTransfer.files, function (file, i) {
      var isImg = /^image\//.test(file.type), isVid = /^video\//.test(file.type);
      if (!isImg && !isVid) return;
      AC.readFileAsDataURL(file).then(function (src) {
        app.cmd.addMediaAt(isVid ? 'video' : 'image', src, w.x + i * 30, w.y + i * 30, AC.baseName(file.name));
      });
    });
  };

  AC.Input = Input;
})(window.AC = window.AC || {});
