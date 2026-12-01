(function (AC) {
  'use strict';

  var MIN_SIZE = 24;
  var MIN_RATIO = 0.3;      // 拖角最小只能缩到「原边框」的 30%
  var SNAP_PX = 7;

  function Cmd(app) { this.app = app; }

  Cmd.prototype.touch = function () {
    if (this.app.doc && this.app.doc.bump) this.app.doc.bump();
    this.app.renderer.invalidate();
    this.app.storage.autosave();
    this.app.ui.refresh();
  };

  /* ---------------- 选择 ---------------- */

  Cmd.prototype.select = function (ids) { this.app.selection.set(ids); this.touch(); };
  Cmd.prototype.selectOnly = function (id) { this.app.selection.only(id); this.touch(); };
  Cmd.prototype.selectNone = function () { this.app.selection.clear(); this.touch(); };

  Cmd.prototype.selectAll = function () {
    this.app.selection.set(this.app.doc.nodes.filter(function (n) { return !n.hidden && n.type !== 'frame'; })
      .map(function (n) { return n.id; }));
    this.touch();
  };

  /* ---------------- 增删 ---------------- */

  Cmd.prototype.addNode = function (type, wx, wy, extra) {
    var app = this.app;
    var d = AC.DEFAULTS[type] || AC.DEFAULTS.note;
    var x = wx === undefined ? app.camera.x + app.camera.vw / 2 / app.camera.scale : wx - d.w / 2;
    var y = wy === undefined ? app.camera.y + app.camera.vh / 2 / app.camera.scale : wy - d.h / 2;
    var n = AC.makeNode(type, Math.round(x), Math.round(y), extra);
    /* 文本卡片的高度是跟着内容走的（autoHeight 平时只在 layoutDirty 那一帧跑）。
       新建时先量一次，否则带着一大段字建出来，卡片还是默认高、字会溢到框外面。 */
    if (n.type === 'text' && n.text) AC.autoHeight(app.measureCtx, n);
    app.history.push();
    app.doc.add(n);
    app.selection.only(n.id);
    this.touch();
    return n;
  };

  /* ---------------- 「一键识别」：卡里那整段文字 → 一张一张卡 ---------------- */

  /** 一段一张卡。只有"整行就是 ---*（三个以上的横杠 + 一个星号）"那一行算分隔符 ——
      用户 2026-10-26 点名把分隔符从 --- 改成 ---*：他贴进来的分镜里本来就有 markdown 那种单独一行的 ---，
      照老写法会被当成断点，一段被切成两半。正文中间夹一个 - 或一个 * 更不算。空段直接丢。 */
  function splitBlocks(src) {
    var out = [], cur = [];
    String(src || '').split(/\r?\n/).forEach(function (ln) {
      if (/^\s*-{3,}\*\s*$/.test(ln)) { out.push(cur.join('\n')); cur = []; }
      else cur.push(ln);
    });
    out.push(cur.join('\n'));
    return out.map(function (s) { return s.replace(/^\s+|\s+$/g, ''); }).filter(function (s) { return s.length; });
  }

  /** 右键菜单「添加一键识别节点」建出来的那张：一张文本卡片 + recog 记号
      （底 / 圆角 / 内缩 / 字号固定成生成面板那一块，见 AC.RECOG；名字前缀走 AC.namePrefix → 「识别N」）。
      建完立刻钉一次大小（#510 #512：就是 480×270 那一档世界尺寸），别等下一帧才对上。 */
  Cmd.prototype.addRecog = function (wx, wy) {
    var n = this.addNode('text', wx, wy, {
      recog: true, background: AC.RECOG.background, radius: AC.RECOG.radius,
      padding: AC.RECOG.padding, fontSize: AC.RECOG.text.font, lineHeight: AC.RECOG.text.lh
    });
    AC.fitRecog(this.app);
    return n;
  };

  /** 点面板上那颗「一键识别」：卡里的文字按 ---* 切开，一段建一张卡，建完按类型各套一个编组框。
      行首是「001-15秒」那一段 → 视频节点（名字「画面N」见 #155、时长跟着秒数走见 #38）；
      否则段里带 @[名字] → 图片节点，名字就用方括号里那几个字（见 #150）；
      两种都不像 → 文本节点，字留在卡上 —— 他贴进来的任何一段都不悄悄丢。
      ⚠ 先看行首再看 @[..]：他那种分镜段里满屏都是 @[许曼-精致常服]，照"有 @ 就算图片"判会把视频段建成图片卡。
      名字 / 比例 / 时长不在这儿自己算：建完走 genPanel.applyPrompt，跟手打提示词同一条现成逻辑。
      摆位：图片那批在识别卡下面靠左、视频那批靠右同一水平线，没标记的文本批压在两批下面（见下面 place）。
      整趟只占撤销一格（snapshot → 建 → 排 → 分组 → commit），一次 Ctrl+Z 全收回。 */
  var RC_LABEL = { image: '图片', video: '视频', text: '文本' };

  Cmd.prototype.recognize = function (node) {
    var app = this.app, doc = app.doc;
    if (!node || !node.recog) return null;
    var blocks = splitBlocks(node.text);
    if (!blocks.length) { app.ui.toast('卡片里还没有内容：双击它，把整段文字贴进来', 1); return null; }
    var by = { image: [], video: [], text: [] }, grouped = {};
    app.history.snapshot();
    blocks.forEach(function (b) {
      var lines = b.split('\n'), head = '';
      for (var i = 0; i < lines.length && !head; i++) if (lines[i].trim()) head = lines[i];
      var type = AC.shotName(head) ? 'video' : AC.mentionName(b) ? 'image' : 'text';
      var n = AC.makeNode(type, Math.round(node.x), Math.round(node.y + node.h + 60),
        type === 'text' ? { text: b } : { prompt: b });
      if (type === 'text' && n.text) AC.autoHeight(app.measureCtx, n);
      doc.add(n);
      if (app.genPanel) app.genPanel.applyPrompt(n);
      by[type].push(n.id);
    });
    var all = [], top = node.y + node.h + 60;
    /* 摆位（用户 2026-10-20：图片节点编组放左边，视频节点编组放右边）：一批一张地排太挤，
       所以每批先 grid 排好，再**整批平移**到属于它的那一格 —— 图片批左上角贴在识别卡下面，
       视频批摆在它右边同一水平线，没标记的文本批压在两批下面一整排。
       ⚠ 缝要按「编组框」的外沿留，不是按卡片：框自己在卡片左/右各让出 GROUP_PAD.x、上面让 top、下面让
       bottom，照卡片边算会让两个框叠掉一角（上下摆那版就是这么量出来的 60 缝才对齐）。 */
    function place(k, ids, ax, ay) {
      if (!ids.length) return null;
      if (ids.length > 1) app.cmd.tidyIds(ids, 'grid');
      var bb = doc.boundsOf(ids);
      var dx = ax - bb.x, dy = ay - bb.y;
      if (dx || dy) ids.forEach(function (id) { var m = doc.byId(id); m.x += dx; m.y += dy; });
      all = all.concat(ids);
      var f = ids.length > 1 ? app.cmd.groupIds(ids) : null;
      if (f) { grouped[k] = f.id; all.push(f.id); }
      return { f: f, bb: bb };
    }
    /* 下一批从哪儿起：下面 = 框底再让出一整条 GROUP_PAD.top（框顶在卡片上面那一截），
       右边 = 框右再让出一整条 GROUP_PAD.x —— 两条缝量出来才都是 60 */
    function under(p) { return p ? (p.f ? p.f.y + p.f.h + 60 + AC.GROUP_PAD.top : p.bb.y + p.bb.h + 60) : top; }
    function rightOf(p) { return p ? (p.f ? p.f.x + p.f.w + 60 + AC.GROUP_PAD.x : p.bb.x + p.bb.w + 60) : node.x; }
    var pi = place('image', by.image, node.x, top);
    var pv = place('video', by.video, rightOf(pi), top);
    place('text', by.text, node.x, Math.max(under(pi), under(pv)));
    app.history.commit();
    app.selection.set(all);
    this.touch();
    var said = [];
    ['image', 'video', 'text'].forEach(function (k) {
      if (by[k].length) said.push(RC_LABEL[k] + ' ' + by[k].length + ' 张' + (grouped[k] ? '（已编组）' : ''));
    });
    app.ui.toast('识别完：建了 ' + (all.length - Object.keys(grouped).length) + ' 张卡 —— ' + said.join('、'));
    return all;
  };

  Cmd.prototype.addImageAt = function (src, wx, wy, from) {
    var app = this.app;
    /* 字节交给媒体库，节点上只留引用；量尺寸要用真正能加载的那个地址 */
    var url = src, ref = AC.Media.keep(src);
    /* 审计⑦（C7）：以前这里 `snapshot()` → 异步量尺寸 → 回调里 `commit()`。
       撤销栈只有**一格** `#mark`（history.js），量尺寸那几十毫秒里任何别的手势一 `snapshot()`
       就把"贴这张图之前"顶掉、一 `commit()` 就把那格清空 —— 回来这一发 commit 读到 null 直接返回：
       **这张贴进来的图没有自己的撤销步**（Ctrl+Z 撤不回它，或者一次撤销把两段一起吞）。
       改成隔壁 `addMediaAt` 那个写法：卡片真进文档的那一刻同步 `push()`，凭据不借那一格。
       建卡的时机一寸没动（仍旧等量完尺寸，所以卡片一出来就是对的宽高）。 */
    AC.sizeOfImage(url, function (iw, ih) {
      var maxSide = 520;
      var s = iw && ih ? Math.min(1, maxSide / Math.max(iw, ih)) : 1;
      var w = Math.round((iw || 360) * s), h = Math.round((ih || 240) * s);
      var n = AC.makeNode('image', Math.round(wx - w / 2), Math.round(wy - h / 2),
        { src: ref, w: w, h: h, nw: iw, nh: ih, made: from || 'file' });
      app.history.push();
      app.doc.add(n);
      app.selection.only(n.id);
      app.tools.set('select');
      this.touch();
    }.bind(this));
    return true;
  };

  /** 往已有媒体/文本节点里塞内容，尺寸不合时按素材比例调整。
      from = 'file'（用户导入的）/ 'gen'（画布里生成的）—— 资产管理那一栏按它分组 */
  Cmd.prototype.setMedia = function (node, src, from) {
    var app = this.app;
    if (!node) return;
    var url = src, ref = AC.Media.keep(src);
    app.history.push();
    /* 换素材 = 旧那份再没人管了：池子按 `node.src` 存元素，src 一换，旧 key 名下那枚还带着声音在 loop。
       于是"画面已经换成新的、耳朵里还是上一份"（跟删卡那一条同一个根，见 deleteSelection）。 */
    if (node.type === 'video' && node.src && node.src !== ref) AC.stopVideo(node.src);
    node.src = ref;
    if (from) node.made = from;
    if (from === 'file') delete node.genBy;
    node.playing = false;
    var probe = node.type === 'video' ? AC.sizeOfVideo : AC.sizeOfImage;
    probe(url, function (iw, ih) {
      if (!iw || !ih) { app.renderer.invalidate(); return; }
      node.nw = iw; node.nh = ih;
      var d = AC.DEFAULTS[node.type];
      if (node.w === d.w && node.h === d.h) {
        var s = Math.min(1, d.w / Math.max(iw, ih));
        node.w = Math.round(iw * s);
        node.h = Math.round(ih * s);
        /* 换素材 = 换了"原边框"：拖角缩小的 30% 下限要按这张素材刚落地时的框算 */
        node.baseW = node.w; node.baseH = node.h;
      }
      app.renderer.invalidate();
      app.ui.refresh();
    });
    this.touch();
  };

  Cmd.prototype.togglePlay = function (node) {
    if (!node || node.type !== 'video' || !node.src) return;
    node.playing = !node.playing;
    var app = this.app;
    /* 第一次点时元素还在加载，getVideo 返回 null —— 不挂回调的话这一声 play() 就永远丢了 */
    var start = function (el) {
      if (!node.playing) { app.renderer.invalidate(); return; }
      if (!el.paused) { app.renderer.invalidate(); return; }
      /* 默认是带声播的（用户 2026-10-14：音量默认开启）。这个浏览器/这台机器不肯让
         带声自动播时 play() 会抛 —— 那就退成静音把画面播起来，别整个不播 */
      var pr = el.play();
      if (pr && pr.catch) pr.catch(function () {
        el.muted = true;
        var again = el.play();
        if (again && again.catch) again.catch(function (e2) { void e2; });
      });
      app.renderer.invalidate();
    };
    var attach = function (u) {
      /* 元素还没就绪时上一版直接 return —— 那一声明 pause 就这么丢了：画面按 node.playing 停了，
         声音等 loadeddata 之后照旧响。所以就绪回调里**两个方向都要落定**，不只补 play。 */
      var 落定 = function (el) {
        if (node.playing) { start(el); return; }
        try { if (!el.paused) el.pause(); } catch (e) { void e; }
        app.renderer.invalidate();
      };
      var v = u && AC.getVideo(u, 落定, node.src);
      if (!v) return;
      落定(v);
      app.renderer.invalidate();
    };
    /* 字节在媒体库里：引用还没落地就先等它，到位再真的播 —— 不能把这一声 play 弄丢 */
    var u0 = AC.Media.url(node.src);
    if (u0) attach(u0); else AC.Media.ensure(node.src).then(attach);
    app.renderer.invalidate();
  };

  /* ---------------- 视频卡片底部那条控制器的动作（播放/进度/音量/截图/全屏） ---------------- */

  /** 这张卡的视频地址（字节还在媒体库里时先返回 null，落地后交给 cb） */
  Cmd.prototype.videoUrl = function (node, cb) {
    if (!node || !node.src) return null;
    var u = AC.Media.url(node.src);
    if (u) { if (cb) cb(u); return u; }
    if (cb) AC.Media.ensure(node.src).then(cb);
    return null;
  };

  /** 拿到这张卡正在用的那个视频元素；还没解码完就等就绪后再回调（不回调就等于这一声没喊出去） */
  Cmd.prototype.videoEl = function (node, cb) {
    if (!node || node.type !== 'video' || !node.src) return;
    this.videoUrl(node, function (u) {
      var v = u && AC.getVideo(u, cb, node.src);
      if (v && cb) cb(v);
    });
  };

  Cmd.prototype.seekTo = function (node, frac) {
    var app = this.app;
    this.videoEl(node, function (el) {
      var d = el.duration || 0;
      if (!d) return;
      try { el.currentTime = AC.clamp(frac, 0, 1) * Math.max(0, d - 0.05); } catch (e) { void e; }
      if (AC.mediaReady) AC.mediaReady();
      app.renderer.invalidate();
    });
  };

  /** 元素建的时候是静音的（不静音浏览器不让自动播），所以用户一动音量就要把这道闸放开 */
  Cmd.prototype.setVolume = function (node, v01) {
    var v = AC.clamp(v01, 0, 1);
    this.videoEl(node, function (el) {
      el.volume = v;
      el.muted = v === 0;
    });
    return v;
  };

  Cmd.prototype.toggleMute = function (node, cb) {
    this.videoEl(node, function (el) {
      el.muted = !el.muted;
      if (!el.muted && !el.volume) el.volume = AC.VBAR.defVol;
      if (cb) cb(el.muted);
    });
  };

  /** 截一帧出来做成图片卡，并连一根线到这张视频卡（用户 2026-10-14：截出来的图要连上视频节点）。
      which = 'cur' 当前这一帧 / 'first' 首帧 / 'last' 尾帧 —— 后两种要先跳过去、等 seeked 画面真换过来再截，
      不然截到的还是眼前这一帧。
      跨域视频会把画布判成"污染"，toDataURL 直接抛 —— 那就如实说截不了，别假装截好了。 */
  Cmd.prototype.snapshot = function (node, which) {
    var app = this.app, self = this;
    which = which || 'cur';
    this.videoEl(node, function (el) {
      var d = el.duration || 0;
      var want = which === 'first' ? 0.04 : which === 'last' ? Math.max(0, d - 0.05) : el.currentTime;
      function grab() {
        var iw = el.videoWidth, ih = el.videoHeight, url = null;
        if (!iw || !ih) { app.ui.toast('这一帧还没解出来：等画面能看见了再截一次', 1); return; }
        try {
          var cv = document.createElement('canvas');
          cv.width = iw; cv.height = ih;
          cv.getContext('2d').drawImage(el, 0, 0, iw, ih);
          url = cv.toDataURL('image/png');
        } catch (e) {
          app.ui.toast('这一帧截不下来：这个视频地址不让读成图片（跨域限制）。' +
            '要留画面就在卡片上右键「导出素材」，或让它先存进本地媒体库', 1);
          return;
        }
        var dd = AC.DEFAULTS.image, s = Math.min(1, dd.w / Math.max(iw, ih));
        var n = AC.makeNode('image', Math.round(node.x), Math.round(node.y + node.h + 40));
        n.name = AC.baseName(node.name || '视频') +
          (which === 'first' ? ' 首帧' : which === 'last' ? ' 尾帧' : ' 截图');
        n.src = AC.Media.keep(url);
        n.made = 'gen';              /* 截图是画布里产出的，归「生成的」 */
        n.nw = iw; n.nh = ih;
        n.w = Math.round(iw * s); n.h = Math.round(ih * s);
        n.baseW = n.w; n.baseH = n.h;
        app.history.push();
        app.doc.add(n);
        /* 线 = 视频 → 这张截图卡（方向按"谁的图给谁用"：视频是产出方，截图是拿出去用的一方） */
        var e = app.doc.addEdge(app.doc.makeEdge(node.id, n.id));
        if (e) app.renderer.flashEdge(e.id);
        /* 选区留在原来那张视频卡上：截图是按卡片底部那颗钮按的，把选中抢走会让控制条当场消失，
           想连着截几帧的人还得再去点一下卡片 —— 位置在气泡里说清楚就够了 */
        self.touch();
        app.renderer.invalidate();
        app.ui.refresh();
        app.ui.toast('已截下' + (which === 'first' ? '首帧' : which === 'last' ? '尾帧' : '当前这一帧') +
          '，放在这张卡下面并连上了线（' + iw + '×' + ih + '）');
      }
      if (which === 'cur' || !d || Math.abs(el.currentTime - want) < 0.02) { grab(); return; }
      /* 跳过去之后等 seeked；1.5 秒不回话也照截，别把人吊着 */
      var doneIt = false;
      var onSeeked = function () {
        if (doneIt) return;
        doneIt = true;
        el.removeEventListener('seeked', onSeeked);
        grab();
      };
      el.addEventListener('seeked', onSeeked);
      try { el.currentTime = want; } catch (err) { onSeeked(); }
      setTimeout(function () {
        if (doneIt) return;
        doneIt = true;
        el.removeEventListener('seeked', onSeeked);
        grab();
      }, 1500);
    });
  };

  /** 全屏：画布里的视频是 drawImage 画上去的，真全屏必须有一个真的 <video> 挂在页面上。
      点它先把卡片里这一路暂停（两处同时播会串音、也白占一份解码），再挂临时播放器接着当前进度播；
      退出全屏自动撤掉。 */
  Cmd.prototype.fullScreen = function (node) {
    var app = this.app;
    this.videoEl(node, function (el) {
      var u = AC.Media.url(node.src);
      if (!u) { app.ui.toast('这个视频还没落地成文件，等它回来再全屏', 1); return; }
      if (el) { try { el.pause(); } catch (e) { void e; } }
      node.playing = false;
      app.renderer.invalidate();
      var v = document.createElement('video');
      v.src = u; v.className = 'ac-fsview';
      v.controls = true; v.loop = true; v.playsInline = true;
      v.volume = el ? el.volume : AC.VBAR.defVol; v.muted = el ? el.muted : false;
      if (el) { try { v.currentTime = el.currentTime; } catch (e) { void e; } }
      document.body.appendChild(v);
      var drop = function () { if (v.parentNode) v.parentNode.removeChild(v); };
      document.addEventListener('fullscreenchange', function h() {
        if (document.fullscreenElement !== v) { document.removeEventListener('fullscreenchange', h); drop(); }
      });
      var pr = v.play(); if (pr && pr.catch) pr.catch(function (e) { void e; });
      var fq = v.requestFullscreen && v.requestFullscreen();
      if (fq && fq.catch) fq.catch(function (e) {
        drop();
        app.ui.toast('全屏被浏览器拦住了（' + String((e && e.message) || e).slice(0, 40) +
          '）：双击卡片可以播放，或把卡片拖大一点看', 1);
      });
    });
  };

  /** 点节点左右两侧的 + ：在旁边新建一个节点并连上线。
      `at` = 世界坐标的一个点（用户从输出端把线拉到画布空白处松手的位置）：
      给了就把新卡片**中心**落在那儿，不给才按老规矩摆在卡片旁边 140 的位置。 */
  /** 从某张卡的输出端（或输入端）就地长一张新卡并连上。
      `many` = 共用那颗 ⊕ 起的手（#292/#383）：那一趟背后是**几张**选中卡，新卡长出来后每张都要连一根，
      不能只连 `from` 那一张（他 2026-11-10 的截图就是这个：两张卡拖到空白处长一张新卡，结果只引用到一张）。
      位置还是按 `at`（松手那个点）算，`many` 只多几根线；一格撤销把新卡和这几根线一起收回。 */
  Cmd.prototype.addConnected = function (from, type, side, at, many) {
    var app = this.app;
    var d = AC.DEFAULTS[type] || AC.DEFAULTS.note;
    var x, y;
    if (at) { x = Math.round(at.x - d.w / 2); y = Math.round(at.y - d.h / 2); }
    else {
      var gap = 140;
      x = side === 'left' ? from.x - gap - d.w : from.x + from.w + gap;
      y = Math.round(from.y + (from.h - d.h) / 2);
    }
    var n = AC.makeNode(type, x, y);
    app.history.push();
    app.doc.add(n);
    /* 要连的名单：给了 many 就每张都连，否则只连那一张（老行为一个字没动） */
    var 要连 = (many && many.length) ? many.slice() : [from.id];
    var 连上了 = 0;
    for (var i = 0; i < 要连.length; i++) {
      var 谁 = 要连[i];
      if (!谁 || 谁 === n.id) continue;
      var e = side === 'left' ? app.doc.addEdge(app.doc.makeEdge(n.id, 谁))
        : app.doc.addEdge(app.doc.makeEdge(谁, n.id));
      if (!e) continue;
      连上了++;
      app.renderer.flashEdge(e.id);
      if (!many) break;                       /* 单张那一路：第一根就是原来那根，不多连 */
    }
    if (!连上了) {                             /* 一张都没连上（名单空/全是新卡自己）：退回老行为，别留下孤零零一张卡 */
      var e0 = side === 'left' ? app.doc.addEdge(app.doc.makeEdge(n.id, from.id))
        : app.doc.addEdge(app.doc.makeEdge(from.id, n.id));
      if (e0) { app.renderer.flashEdge(e0.id); }
    }
    app.selection.only(n.id);
    this.touch();
    return n;
  };

  /** 工具栏/菜单/拖放选完文件后落地一个媒体节点。name 传文件名（去扩展名），
      没给就还是自动编号「图片N」；from 见 setMedia（这一路进来的默认 'file'） */
  Cmd.prototype.addMediaAt = function (type, src, wx, wy, name, from) {
    var app = this.app, d = AC.DEFAULTS[type] || AC.DEFAULTS.image;
    var url = src, ref = AC.Media.keep(src);
    app.history.push();
    var n = AC.makeNode(type, Math.round(wx - d.w / 2), Math.round(wy - d.h / 2),
      { src: ref, name: name || '', made: from || 'file' });
    app.doc.add(n);
    app.selection.only(n.id);
    var probe = type === 'video' ? AC.sizeOfVideo : AC.sizeOfImage;
    probe(url, function (iw, ih) {
      if (!iw || !ih) { app.renderer.invalidate(); return; }
      n.nw = iw; n.nh = ih;
      var s = Math.min(1, d.w / Math.max(iw, ih));
      n.w = Math.round(iw * s); n.h = Math.round(ih * s);
      n.baseW = n.w; n.baseH = n.h;        // 拖角缩小的 30% 下限按这个"原边框"算
      app.renderer.invalidate();
      app.ui.refresh();
      app.storage.autosave();
    });
    this.touch();
    return n;
  };

  Cmd.prototype.deleteSelection = function () {
    var app = this.app;
    if (!app.selection.ids.length && !app.selectedEdges.length) return;
    app.history.push();
    /* 删卡之前先把这张卡名下的视频元素按停：卡片没了，池子里那枚还在 loop + 带声地播，
       而他只看得见"卡删了声音还跟着放"（2026-11-06 报的那条）。淘汰那一条故意不踢在播的，
       所以这一声只能在这儿主动喊。 */
    app.selection.ids.forEach(function (id) {
      var n = app.doc.byId(id);
      if (n && n.type === 'video' && n.src) AC.stopVideo(n.src);
    });
    if (app.selectedEdges.length) app.doc.removeEdges(app.selectedEdges.slice());
    app.selectedEdges = [];
    if (app.selection.ids.length) app.doc.removeNodes(app.selection.ids.slice());
    app.selection.clear();
    this.touch();
  };

  var COPY_GAP = 50;            // 复制出来的卡片跟原卡之间空这么多世界像素
  var COPY_SUFFIX = '-副本';    // 复制出来的卡片名字后缀
  Cmd.prototype.duplicate = function (ids) {
    var app = this.app, doc = app.doc;
    ids = ids || app.selection.ids.slice();
    if (!ids.length) return;
    var created = [];
    app.history.push();
    /* 复制出来的那张摆在**原来那张的左边**，两张之间空 50 世界像素（用户 2026-10-21 #233：
       以前是往右下挪 24，新卡容易压在别的卡上、也看不出哪张是刚复制的）；名字后面加「-副本」。 */
    var 新对应 = {};        /* 原 id → 副本 id：来源卡本身也在这一批里时，副本之间要照连（见下面那段） */
    ids.forEach(function (id) {
      var src = doc.byId(id);
      if (!src) return;
      var copy = AC.makeNode(src.type, src.x, src.y, JSON.parse(JSON.stringify(src)));
      /* 位置必须在 makeNode **之后**写：那份 extra 里本来就带着原卡的 x/y，会把传进去的坐标盖掉 */
      copy.x = src.x - (src.w || 0) - COPY_GAP;
      copy.y = src.y;
      copy.id = AC.uid(src.type[0]);
      copy.z = doc.nextZ();
      copy.name = String(src.name || '') + COPY_SUFFIX;
      doc.add(copy);
      新对应[src.id] = copy.id;
      created.push(copy.id);
    });
    /* #496：参考图是**连线**挂进来的（`refCards` 只认"连进来的那一头"，见 genPanel.js:177），
       以前这里只搬卡片不搬线 → 副本那一排参考图是空的，他得重新拖一遍线；更糟的是提示词里那些
       `@[名字]【参考图N】` 是按名单下标写的，名单空了那些标识就成了指向不存在东西的死字。
       现在把"连进原卡的每一根线"照原样给副本也连一根：
       · 遍历 `doc.edges` 的原顺序 → 同类里的先后跟原卡一致，「参考图N」编号不会错位；
       · `via`（手拖 / 'match' 匹配素材 / 'at' @挑的）一起带走 —— 那根线上那颗 ✕ 才知道该剪线还是只删标识；
       · 来源是编组框、或线进的是框（'group' / 'group-in'）都不用这里特判：`refCards` 是按线展开的；
       · 两张卡互相引用、又一起被选中复制：副本连**副本**，不要连回原卡（`新对应[e.from]`）；
       · 只搬"连进来的"那一头 —— 原卡作为别人的参考时那根**出去的线**不复制，
         否则副本会凭空变成第三张卡的参考图（那可不是他要的"一起复制过来"）。
       ⚠ `node.refs`（匹配素材那份名单）本来就存在卡片自己身上，上面那份 JSON 深拷贝已经带过来了。 */
    var 要补的线 = [];
    doc.edges.forEach(function (e) {
      if (!新对应[e.to]) return;
      var extra = {};
      ['via', 'fromSide', 'toSide', 'dashed', 'label'].forEach(function (k) {
        if (e[k] !== undefined) extra[k] = e[k];
      });
      要补的线.push([新对应[e.from] || e.from, 新对应[e.to], extra]);
    });
    要补的线.forEach(function (t) { doc.addEdge(doc.makeEdge(t[0], t[1], t[2])); });
    app.selection.set(created);
    this.touch();
  };

  /* ---------------- 移动 / 缩放 ---------------- */

  /* 拖动时的对齐吸附候选 = **最初那一版**：每张卡的左右边、上下边，**再加横竖两条中线**
     （用户 2026-10-21 晚点名要回这个效果：#214-2 那次只留边框，中线一去掉，"两张卡中心对成一条线"
     这种最常用的对齐就没了。端口点正好压在中线那个位置上，所以拖动时看着像吸在小端点上 ——
     这一条他知道，还是要这个手感）。
     每条候选都带上自己那张卡在**垂直方向上的范围**（a..b）：参考线照着"这两张卡合起来多长"画，
     不拉成贯穿整屏的延长线（#220 定的，样式=高亮白短虚线）。
     整组/居中对齐另有一个右键那份「对齐」，那是按包围盒摆位置的，跟这里的吸附互不影响。 */
  Cmd.prototype.snapTargets = function (excludeIds) {
    var doc = this.app.doc, out = { xs: [], ys: [] };
    /* 审计⑦（C3）：排除"正在拖的这几张"以前是 `excludeIds.indexOf(n.id)` —— 每张卡都线性扫一遍选中名单，
       全选 800 张拖一下 = 每次 pointermove 约 64 万次比较（这函数就在 input.js:328 那个每帧调用的分支里）。
       现在先建一份字典再扫表（O(n)）；传进来的是 Set / Selection（自带 has）就直接用它问。
       同文件 `raiseToTop` 早就为同一个坑换成字典了，注释里写着"框选 3000 张再拖就是 240 万次比较"。 */
    var 排 = excludeIds && excludeIds.has ? excludeIds : null, i;
    if (!排 && excludeIds && excludeIds.length) {
      排 = {};
      for (i = 0; i < excludeIds.length; i++) 排[excludeIds[i]] = 1;
    }
    function 是排除的(id) {
      if (!排) return false;
      return 排.has ? 排.has(id) : !!排[id];
    }
    doc.nodes.forEach(function (n) {
      if (n.hidden || 是排除的(n.id)) return;
      out.xs.push({ v: n.x, a: n.y, b: n.y + n.h }, { v: n.x + n.w, a: n.y, b: n.y + n.h },
        { v: n.x + n.w / 2, a: n.y, b: n.y + n.h });
      out.ys.push({ v: n.y, a: n.x, b: n.x + n.w }, { v: n.y + n.h, a: n.x, b: n.x + n.w },
        { v: n.y + n.h / 2, a: n.x, b: n.x + n.w });
    });
    return out;
  };

  /** 返回 {dx,dy, guides:[{axis,pos,from,to}]} —— from/to 就是这条线该画到哪（两张对上的卡合起来的范围） */
  Cmd.prototype.snapMove = function (rect, excludeIds) {
    var app = this.app, tol = SNAP_PX / app.camera.scale;
    if (!app.snap) return { dx: 0, dy: 0, guides: [] };
    var t = this.snapTargets(excludeIds);
    var candX = [rect.x, rect.x + rect.w, rect.x + rect.w / 2];
    var candY = [rect.y, rect.y + rect.h, rect.y + rect.h / 2];
    var best = { dx: 0, dy: 0, guides: [] };
    var bx = null, by = null;
    t.xs.forEach(function (tx) {
      candX.forEach(function (cx) {
        var d = tx.v - cx;
        if (Math.abs(d) <= tol && (bx === null || Math.abs(d) < Math.abs(bx.d))) bx = { d: d, t: tx };
      });
    });
    t.ys.forEach(function (ty) {
      candY.forEach(function (cy) {
        var d = ty.v - cy;
        if (Math.abs(d) <= tol && (by === null || Math.abs(d) < Math.abs(by.d))) by = { d: d, t: ty };
      });
    });
    if (bx !== null) {
      best.dx = bx.d;
      best.guides.push({ axis: 'v', pos: rect.x + bx.d,
        from: Math.min(rect.y, bx.t.a), to: Math.max(rect.y + rect.h, bx.t.b) });
    }
    if (by !== null) {
      best.dy = by.d;
      best.guides.push({ axis: 'h', pos: rect.y + by.d,
        from: Math.min(rect.x, by.t.a), to: Math.max(rect.x + rect.w, by.t.b) });
    }
    return best;
  };

  Cmd.prototype.moveBy = function (ids, dx, dy) {
    var app = this.app;
    /* 审计①：方向键 / 批量挪都走这里，dx|dy 是坏数就不挪（见 AC.geomOk） */
    if (!AC.geomOk(app, '按位移挪卡片', [dx, dy])) return;
    this.moveSet(ids).forEach(function (id) {
      var n = app.doc.byId(id);
      if (!n || n.locked) return;
      n.x += dx; n.y += dy;
      AC.clampIntoGroup(app.doc, n);
    });
  };

  /** 图片/视频/文本这三种卡片只能等比缩放，没有自由拉伸这一档：
      素材原始比例已知就按素材（图片 3:2 就永远 3:2），没探测到尺寸时退回"卡片当前比例"锁住 ——
      否则空图片节点（还没上传过、nw=0）就能被随便拽成长条。
      便签/画板是排版容器，保持自由拉伸。 */
  AC.ratioOf = function (node, start) {
    var box = start && start.w > 0 && start.h > 0 ? start.w / start.h : 0;
    if (AC.isMedia(node)) return node.nw && node.nh ? node.nw / node.nh : box;
    if (node.type === 'text') return box;
    return 0;
  };

  Cmd.prototype.resize = function (node, handle, wx, wy, start) {
    var app = this.app;
    /* 审计①：拖角这一路把指针世界坐标直接算成 x0..y1 再写回节点，四个数任一个是坏数就整笔不写
       （写了就把这张卡送进画不出来的状态） */
    if (!AC.geomOk(app, '拖角缩放', [node.x, node.y, node.w, node.h, wx, wy])) return;
    var x0 = node.x, y0 = node.y, x1 = node.x + node.w, y1 = node.y + node.h;
    var ar = AC.ratioOf(node, start);
    /* 下限：只能缩到「原边框」的 30%（你定的）；MIN_SIZE 还是绝对地板，
       防止老工程里没存 baseW 的节点被拽没 */
    var fw = Math.max(MIN_SIZE, (node.baseW || node.w) * MIN_RATIO);
    var fh = Math.max(MIN_SIZE, (node.baseH || node.h) * MIN_RATIO);

    if (ar) {
      /* 等比：把指针位置投影到「这个比例的对角线」上求边长。
         不能取"被框住的较小那个盒"：只横向拖一张宽卡片时高度会把宽度顶回去，
         结果拖半天一动也不动，看起来像手柄坏了。 */
      var wide = handle.indexOf('w') < 0;   // 拖右边缘 → 左边是锚
      var high = handle.indexOf('n') < 0;   // 拖下边缘 → 上边是锚
      var ax = wide ? x0 : x1, ay = high ? y0 : y1;
      var h = (Math.abs(wx - ax) * ar + Math.abs(wy - ay)) / (ar * ar + 1);
      var w = h * ar;
      /* 两条边一起按同一个倍数抬，才不至于把锁定好的比例弄歪 */
      var up = Math.max(fw / w, fh / h, 1);
      if (up > 1) { w *= up; h *= up; }
      if (wide) { x0 = ax; x1 = ax + w; } else { x1 = ax; x0 = ax - w; }
      if (high) { y0 = ay; y1 = ay + h; } else { y1 = ay; y0 = ay - h; }
    } else {
      if (handle.indexOf('w') >= 0) x0 = Math.min(wx, x1 - fw);
      if (handle.indexOf('e') >= 0) x1 = Math.max(wx, x0 + fw);
      if (handle.indexOf('n') >= 0) y0 = Math.min(wy, y1 - fh);
      if (handle.indexOf('s') >= 0) y1 = Math.max(wy, y0 + fh);
    }
    node.x = Math.round(x0); node.y = Math.round(y0);
    node.w = Math.round(x1 - x0); node.h = Math.round(y1 - y0);

    /* 文本是"整张卡片被放大"：字号和内边距跟宽同步长，不然只是重新折行，看不出缩放 */
    if (node.type === 'text' && start && start.w > 0 && start.fontSize) {
      var k = node.w / start.w;
      node.fontSize = AC.clamp(Math.round(start.fontSize * k), 6, 400);
      node.padding = Math.round((start.padding || 0) * k);
    }
    app.layoutDirty = true;
  };

  /** 一抓起就把这组节点提到最上层（组内相对顺序不动）。
      层级排序的菜单按你要求去掉了，重叠时"谁在上面"只剩这一条规则：正在拖的永远在最上。
      调用时机是手势开始时（history.snapshot 之后），所以撤销会把层级一起还原。 */
  Cmd.prototype.raiseToTop = function (ids) {
    var doc = this.app.doc;
    /* 从下往上发号：拿到最大 z 的必须是原本就在最上面那个，不然一组一起拖会把组内顺序反过来。
       挑成员用 Set：框选 3000 张再拖，`nodes.filter(ids.indexOf)` 就是 240 万次比较。 */
    var want = {};
    for (var i = 0; i < ids.length; i++) want[ids[i]] = 1;
    doc.nodes.filter(function (n) { return want[n.id]; })
      .sort(function (a, b) { return a.z - b.z; })
      .forEach(function (n) { n.z = doc.nextZ(); });
    doc.invalidateOrder();      // 只改了 z、没增删节点，那两个缓存得自己作废
  };

  /* ---------------- 编组 ----------------
     一个编组 = 画布上一个 frame 节点（框自己就是那个节点，会跟着工程存），
     成员卡片把框的 id 记在自己的 groupId 上。这样框能被别的卡片压住、能单独选中、
     能拖能延伸，而"谁在框里"这条信息仍然跟着节点走。 */

  /** 选中里挑出能进组的（框自己不算成员，也不给套娃） */
  function groupableIds(app) {
    var doc = app.doc;
    return app.selection.ids.filter(function (id) {
      var n = doc.byId(id);
      return n && n.type !== 'frame' && !n.hidden;
    });
  }

  /** 选中两个以上节点 → 套一个编组框。返回那个框节点（不够两个返回 null）。 */
  Cmd.prototype.group = function () {
    var app = this.app;
    var ids = groupableIds(app);
    if (ids.length < 2) { app.ui.toast('选中两个以上节点才能编组', 1); return null; }
    app.history.push();
    var f = this.groupIds(ids);
    if (f) app.selection.only(f.id);
    this.touch();
    return f;
  };

  /** 编组框本体（不动撤销格、不重画）：`group` 和「一键识别」批量建完自动分组都走这一份，
      免得两处各写一遍框的尺寸算法。够不上两个成员返回 null。 */
  Cmd.prototype.groupIds = function (ids) {
    var app = this.app, doc = app.doc;
    var list = (ids || []).map(function (id) { return doc.byId(id); })
      .filter(function (n) { return n && n.type !== 'frame' && !n.hidden; });
    if (list.length < 2) return null;
    var bb = doc.boundsOf(list.map(function (n) { return n.id; })), P = AC.GROUP_PAD;
    var f = AC.makeNode('frame', Math.round(bb.x - P.x), Math.round(bb.y - P.top), {
      w: Math.round(bb.w + P.x * 2), h: Math.round(bb.h + P.top + P.bottom)
    });
    doc.add(f);
    list.forEach(function (n) { n.groupId = f.id; });
    return f;
  };

  /** 打散：框没了，成员留在原地不动。选中框或选中框里任意一张卡都能打散它。 */
  Cmd.prototype.ungroup = function () {
    var app = this.app, doc = app.doc;
    var gids = [], freed = [];
    app.selection.ids.forEach(function (id) {
      var n = doc.byId(id);
      if (!n) return;
      var gid = n.type === 'frame' ? n.id : n.groupId;
      if (!gid || gids.indexOf(gid) >= 0) return;
      gids.push(gid);
    });
    if (!gids.length) return;
    app.history.push();
    gids.forEach(function (gid) {
      doc.members(gid).forEach(function (o) {
        o.groupId = null;
        freed.push(o.id);
      });
      var f = doc.byId(gid);
      if (f) doc.removeNodes([gid]);
    });
    app.selection.set(freed);
    this.touch();
  };

  /** 拖别的节点时这一抓要跟着走哪些 id：选中了编组框 = 框和它所有成员一起走。
      input 的拖动、方向键、层级提升都问这一个，免得三处各算一套。 */
  Cmd.prototype.moveSet = function (ids) {
    var app = this.app, doc = app.doc, out = [], seen = {};
    ids.forEach(function (id) {
      var n = doc.byId(id);
      if (!n) return;
      if (out.indexOf(id) < 0) out.push(id);
      if (n.type !== 'frame') return;
      doc.members(n.id).forEach(function (m) {
        if (!seen[m.id]) { seen[m.id] = 1; out.push(m.id); }
      });
    });
    return out;
  };

  /** 成员不许走出自己的框（用户 2026-10-19：「编组后组中的节点卡片只能在编组框内」）。
      拖框整体走时两边一起动，天然满足；这里只管单独拖某一张卡的情况。
      卡片比框还大时不硬夹（夹了会把卡片整个顶到框外），照原样放下。 */
  AC.clampIntoGroup = function (doc, n) {
    if (!n.groupId) return;
    var f = doc.byId(n.groupId);
    if (!f || f.type !== 'frame') { n.groupId = null; return; }
    if (n.w > f.w || n.h > f.h) return;
    /* 审计①：夹取本身不该产坏数，但它是"每张被挪动的卡都要过一遍"的那一站 ——
       卡或框已经是坏数时这里绝不能再往下写（NaN < NaN 为假，clamp 会把 NaN 原样传下去） */
    if (!AC.numOk(n.x, n.y, n.w, n.h, f.x, f.y, f.w, f.h)) return;
    n.x = Math.round(AC.clamp(n.x, f.x, f.x + f.w - n.w));
    n.y = Math.round(AC.clamp(n.y, f.y, f.y + f.h - n.h));
  };

  /** 拖编组框的四条边：上下左右都能延伸。往里收不许把成员关在门外 ——
      边框最少要贴着成员的外沿（用户 2026-10-19 只说了能延伸，收多紧这条是我定的）。 */
  Cmd.prototype.resizeGroup = function (f, edge, wx, wy, start) {
    var app = this.app;
    /* 审计①：同 resize —— 坏数写进框上，整个编组（含框里每张卡的夹取）一起坏掉 */
    if (!AC.geomOk(app, '拖编组框的边', [f.x, f.y, f.w, f.h, wx, wy, start.x, start.y, start.w, start.h])) return;
    var list = this.app.doc.members(f.id);
    var bb = list.length ? AC.aabb(list) : null;
    var MIN = 120;
    var x0 = start.x, y0 = start.y, x1 = start.x + start.w, y1 = start.y + start.h;
    if (edge === 'n') y0 = Math.min(wy, bb ? bb.y : y1 - MIN);
    if (edge === 's') y1 = Math.max(wy, bb ? bb.y + bb.h : y0 + MIN);
    if (edge === 'w') x0 = Math.min(wx, bb ? bb.x : x1 - MIN);
    if (edge === 'e') x1 = Math.max(wx, bb ? bb.x + bb.w : x0 + MIN);
    f.x = Math.round(Math.min(x0, x1 - MIN));
    f.y = Math.round(Math.min(y0, y1 - MIN));
    f.w = Math.round(Math.max(MIN, x1 - x0));
    f.h = Math.round(Math.max(MIN, y1 - y0));
  };

  /** 把编组框撑到刚好装得下它所有成员。卡片被放大、被挪到框边外面时兜这一手 ——
      "成员只能在框内"这条对程序改的位置也算数（拖角缩放、统一尺寸那些不走 clampIntoGroup） */
  function growBox(doc, gid) {
    var f = doc.byId(gid);
    if (!f) return;
    var bb = AC.aabb(doc.members(gid));
    if (!bb) return;
    if (!AC.numOk(f.x, f.y, f.w, f.h)) return;      // 审计①：框自己坏了就别再往上算
    var P = AC.GROUP_PAD;
    f.x = Math.min(f.x, Math.round(bb.x - P.x));
    f.y = Math.min(f.y, Math.round(bb.y - P.top));
    f.w = Math.round(Math.max(f.w, bb.x + bb.w - f.x + P.x));
    f.h = Math.round(Math.max(f.h, bb.y + bb.h - f.y + P.bottom));
  }

  /** 把框**正好套回**成员外面（四边都留 GROUP_PAD）：只有"整理"这种他主动要重排的时候用。
      growBox 只撑不缩是为了"拖一张卡片不该把框缩小"，但排完列还留着旧的大框，
      卡片到边框的距离就不是 40 了（用户 2026-10-20 要的是三种排法都保持 40）。 */
  function fitBox(doc, gid) {
    var f = doc.byId(gid);
    if (!f) return;
    var bb = AC.aabb(doc.members(gid));
    if (!bb) return;
    var P = AC.GROUP_PAD;
    f.x = Math.round(bb.x - P.x);
    f.y = Math.round(bb.y - P.top);
    f.w = Math.round(bb.w + P.x * 2);
    f.h = Math.round(bb.h + P.top + P.bottom);
  }

  /** 这批节点里凡是组成员（或框本身），把它们所属的框撑大到装得下 */  Cmd.prototype.growBoxesOf = function (ids) {
    var doc = this.app.doc, seen = {};
    ids.forEach(function (id) {
      var n = doc.byId(id);
      if (!n) return;
      if (n.type === 'frame') { growBox(doc, n.id); return; }
      if (n.groupId && !seen[n.groupId]) { seen[n.groupId] = 1; growBox(doc, n.groupId); }
    });
  };

  /** 把一批卡片排整齐。mode：'grid' 宫格 / 'h' 水平一排 / 'v' 垂直一列。
      给了 box（编组框）就把整块在框里居中；没给就从这批卡片现在最左上角起排。
      列数：横排 = 一张一行都不排、竖排 = 一列、宫格 = 按张数开方（尽量凑成方块，不看框宽 —— 见下面那句注释）。
      先后顺序不变：横排按左右、竖排和宫格按上下。
      只挪位置不改大小；不压 history（调用方自己 push，撤销才是一格）。
      ⚠ 间距按"两张卡的实际边到边 = 40"排（用户 2026-10-20 钉的：三种排法都保持 40）：
      以前是"格子大小 = 这堆里最大的那张 + 40 的间距"，卡片不一样大时边上量出来就是 46、51 而不是 40。
      现在一行内往后挪是"上一张的宽 + 40"，一行的高度 = 这一行里最高的那张 + 40，量出来永远是 40。 */
  /* 排列的算法只有一份：把"要排的东西"当矩形看 —— 一张卡是一格，一整组编组框也算一格。
     分行 + 行内边到边正好 gap=40 + 宫格按格数开方取列；算完给每格写上 tx/ty，返回落位后的总外框。
     box 给了就往里居中排（编组框上那颗「整理」走的就是这一条），没给就以这批最左上角为原点。 */
  function layoutRects(items, mode, box) {
    var P = AC.GROUP_PAD, gap = 40;
    var ordered = items.slice().sort(mode === 'h'
      ? function (a, b) { return (a.x - b.x) || (a.y - b.y); }
      : function (a, b) { return (a.y - b.y) || (a.x - b.x); });
    var cols = mode === 'h' ? ordered.length : mode === 'v' ? 1 : Math.ceil(Math.sqrt(ordered.length));
    /* 分行 + 每行的实际宽度 / 高度（行内一张挨一张，边到边正好 gap） */
    var rows = [];
    ordered.forEach(function (n, i) {
      var ri = Math.floor(i / cols);
      if (!rows[ri]) rows[ri] = [];
      rows[ri].push(n);
    });
    var rowW = rows.map(function (r) {
      return r.reduce(function (a, n) { return a + n.w + (a > 0 ? gap : 0); }, 0);
    });
    var rowH = rows.map(function (r) { return r.reduce(function (a, n) { return Math.max(a, n.h); }, 0); });
    var widest = rowW.reduce(function (a, b) { return Math.max(a, b); }, 0);
    var totalH = rowH.reduce(function (a, b) { return a + b; }, 0) + gap * (rows.length - 1);
    var ox, oy;
    if (box) {
      /* 宫格按格数开方取列（跟没框那条路同一个式子）。
         ⚠ 不能按"框的可用宽度塞得下几列"算（原来就是那样）：先点「水平排列」会把框撑到正好一行宽，
         再点宫格就算出"列数 = 张数"，排出来还是原来那一排 —— 用户 2026-10-20 报的"宫格排不动"。 */
      var innerW = Math.max(box.w - P.x * 2, widest), innerH = Math.max(box.h - P.top - P.bottom, totalH);
      ox = box.x + P.x + Math.max(0, (innerW - widest) / 2);
      oy = box.y + P.top + Math.max(0, (innerH - totalH) / 2);
    } else {
      var bb0 = AC.aabb(ordered) || { x: 0, y: 0 };
      ox = bb0.x; oy = bb0.y;
    }
    rows.forEach(function (r, ri) {
      var x = ox + (widest - rowW[ri]) / 2, y = oy;
      for (var k = 0; k < ri; k++) y += rowH[k] + gap;
      r.forEach(function (n) {
        n.tx = Math.round(x);
        n.ty = Math.round(y + (rowH[ri] - n.h) / 2);
        x += n.w + gap;
      });
    });
    return AC.aabb(ordered.map(function (n) { return { x: n.tx, y: n.ty, w: n.w, h: n.h }; }));
  }

  Cmd.prototype.tidyIds = function (ids, mode, box) {
    var doc = this.app.doc;
    var list = ids.map(function (id) { return doc.byId(id); })
      .filter(function (n) { return n && !n.locked && n.type !== 'frame'; });
    if (list.length < 2) return null;
    var items = list.map(function (n) { return { x: n.x, y: n.y, w: n.w, h: n.h, n: n }; });
    var bb = layoutRects(items, mode, box);
    items.forEach(function (it) {
      /* 同 shiftUnits 那条规矩：NaN 一旦写进坐标，这张卡从此画不出来（#213-1） */
      if (!isFinite(it.tx) || !isFinite(it.ty)) return;
      it.n.x = it.tx; it.n.y = it.ty;
    });
    return bb;
  };

  /** 编组框上的「整理」：排完把框**正好套回**成员外面 —— 四边都留 GROUP_PAD 那一圈（用户 2026-10-20：
      卡片之间 40、卡片到边框也 40，三种排法都一样）。拖卡片时只撑不缩（growBox），
      但"整理"是他主动要重排的，排完就该重新贴合，不然框会一直停在原来那个大尺寸上。 */
  Cmd.prototype.tidyGroup = function (gid, mode) {
    var app = this.app, doc = app.doc;
    var f = doc.byId(gid);
    if (!f) return;
    var list = doc.members(gid);
    if (list.length < 2) { app.ui.toast('这个组里只有一张卡片，不用整理', 1); return; }
    app.history.push();
    this.tidyIds(list.map(function (n) { return n.id; }), mode, { x: f.x, y: f.y, w: f.w, h: f.h });
    fitBox(doc, gid);
    this.touch();
  };

  /** 多选右键那三颗排列（不在编组框里也能用）：从这批卡片现在最左上角起排，
      排完把它们所属的编组框撑大（在组里的卡片不许因为排列跑出框） */
  Cmd.prototype.tidySelection = function (mode) {
    var app = this.app, doc = app.doc, ids = app.selection.ids;
    /* 编组框也算"一格"：框 + 它组里所有卡片一起排（用户 2026-10-22 17:3x：框选几个编组框 →
       右键 → 宫格 / 水平 / 垂直排列也要能用）。
       ⚠ 原来这里先把 frame 滤掉再数"够不够两个"—— 只选框时永远数到 0，只会回一句
       「选中两个以上节点才能排列」，那三颗点了跟没点一样。
       排完不直接写坐标，走 align 一直在用的那条路（shiftUnits）：整组同步位移，
       框四周一圈还是 40，不会出现"框挪走了、里面的卡片留在原地"。 */
    var units = this.alignUnits(ids).filter(function (u) {
      var n = doc.byId(u.ids[0]);
      return n && !n.locked;
    });
    /* 「排这一堆散卡」那一档的人数：框已经在选中里的成员**不算**（编组是一个整体 #203 ——
       只选一框 + 它自己那两张时若把它们当散卡排，会变成"卡片挪走了、框留在原地"） */
    var inFrame = {};
    ids.forEach(function (id) {
      var q = doc.byId(id);
      if (q && q.type === 'frame') inFrame[id] = 1;
    });
    var loneCards = ids.filter(function (id) {
      var q = doc.byId(id);
      return q && q.type !== 'frame' && !q.locked && !(q.groupId && inFrame[q.groupId]);
    }).length;
    if (units.length < 2 && loneCards < 2) {
      app.ui.toast('选中两个以上节点才能排列', 1);
      return;
    }
    app.history.push();
    if (units.length >= 2) {
      var items = units.map(function (u) { return { x: u.x, y: u.y, w: u.w, h: u.h, u: u }; });
      layoutRects(items, mode, null);
      this.shiftUnits(items.map(function (it) {
        return { ids: it.u.ids, dx: it.tx - it.u.x, dy: it.ty - it.u.y };
      }));
    } else {
      /* 一格里装着好几张卡、框本身没被选上 —— 那是"排这一堆卡"，跟以前同一条路 */
      this.tidyIds(ids, mode);
    }
    this.growBoxesOf(ids);
    this.touch();
  };

  /** 统一尺寸（用户 2026-10-19 多选右键要的三颗）：
      'big' = 都改成跟这堆里**最大**那张一样大的外框、'small' = 跟**最小**那张一样大的外框、
      'default' = 各自回到自己那一类新建时的大小（图片/视频 480×270、文本 480×281、便签 260×180）。
      大/小两档是"装进同一个外框"，每张保持自己的比例 —— 卡片本来就只能等比缩放，
      所以外框一样大、里面的图不会被拉歪；每张绕自己的中心改，不跑位。 */
  Cmd.prototype.unifySize = function (ids, how) {
    var app = this.app, doc = app.doc;
    var list = (ids || app.selection.ids).map(function (id) { return doc.byId(id); })
      .filter(function (n) { return n && !n.locked && n.type !== 'frame'; });
    if (!list.length) return;
    app.history.push();
    if (how === 'default') {
      list.forEach(function (n) {
        var d = AC.DEFAULTS[n.type] || AC.DEFAULTS.note;
        if (!AC.numOk(n.x, n.y, n.w, n.h)) return;              // 审计①
        n.x = Math.round(n.x + (n.w - d.w) / 2);
        n.y = Math.round(n.y + (n.h - d.h) / 2);
        n.w = d.w; n.h = d.h;
      });
    } else {
      var ref = list.reduce(function (a, b) {
        var aa = a.w * a.h, ba = b.w * b.h;
        return how === 'big' ? (ba > aa ? b : a) : (ba < aa ? b : a);
      });
      list.forEach(function (n) {
        /* 审计①：n.w 是 0 或坏数时 `ref.w / n.w` 直接出 Infinity，乘回来就是 NaN ——
           整张卡会写进画不出来的状态，所以这一张跳过 */
        if (!AC.numOk(n.x, n.y, n.w, n.h) || !(n.w > 0) || !(n.h > 0)) return;
        var s = Math.min(ref.w / n.w, ref.h / n.h);
        var w = Math.max(MIN_SIZE, Math.round(n.w * s)), h = Math.max(MIN_SIZE, Math.round(n.h * s));
        n.x = Math.round(n.x + (n.w - w) / 2);
        n.y = Math.round(n.y + (n.h - h) / 2);
        n.w = w; n.h = h;
      });
    }
    app.layoutDirty = true;
    this.growBoxesOf(list.map(function (n) { return n.id; }));
    this.touch();
  };

  /** 一键生成：框里每张写了提示词的卡片，**一次全点下去**（用户 2026-10-20 #196），
      不等上一张出完图 —— 卡片当场全部亮"生成中"，谁先生成好谁先回写到自己那张卡上。
      豆包只有一扇网页窗口，一次只能跑一单，所以"跑"是在 doubaoWeb 里一张接一张轮的
      （排在前面的那张占着窗口时，后面的卡片上写「排队中：前面还有 N 单」）；
      两单真同时灌进同一个输入框会互相把对方那条对话切走（#68 那次"第二次点发送发不出去"）。
      没写提示词的跳过，已经在生成的不重复点（再点会作废它那一单，图回来只算晚到丢掉），最后如实报数。 */
  Cmd.prototype.generateGroup = function (gid) {
    var app = this.app;
    var list = app.doc.members(gid).filter(function (n) { return AC.isCard(n) && !n.locked && !n.hidden; });
    if (!list.length) { app.ui.toast('这个组里没有可生成的卡片节点', 1); return; }
    /* 有没有提示词 = 自己框里那段 + 连进来的文本卡那段（文本直连这张卡、或连到它所在编组框的输入端都算，
       见 genPanel.linkedPrompt）。只看 n.prompt 会把"整组共用一张文本卡当提示词"的编组当成没写词，
       一键生成一张都不发。 */
    /* 文本卡本体有字也算写了词（他 2026-11-09：多张"图片→文本"的反推卡编组一键生成）。
       ⚠ 但已经往外连线当提示词用的文本卡不算 —— 那是别人的词，一键生成不该把它的正文重写掉。 */
    var 当提示词用 = function (n) {
      if (!n || n.type !== 'text') return false;
      var es = app.doc.edges;
      for (var i = 0; i < es.length; i++) if (es[i].from === n.id) return true;
      return false;
    };
    var hasPrompt = function (n) {
      return !!String(n.prompt || '').trim() ||
        (n.type === 'text' && !当提示词用(n) && !!String(n.text || '').trim()) ||
        !!app.genPanel.linkedPrompt(n);
    };
    var todo = list.filter(hasPrompt);
    var skip = list.length - todo.length;
    if (!todo.length) {
      app.ui.toast('组里 ' + list.length + ' 张卡片都没写提示词（自己框里和连进来的文本卡都是空的）：先在卡片下面那句里写点什么', 1);
      return;
    }
    var fire = todo.filter(function (n) { return !app.genPanel.isBusy(n.id); });
    var again = todo.length - fire.length;
    if (!fire.length) {
      app.ui.toast('组里 ' + todo.length + ' 张都已经在生成了（每张各排各的队），这次不重复点', 1);
      return;
    }
    /* **这一批不止一张**才给面板挂这个标记：豆包那条路上"每张都把自己那条对话跳出来看一眼、
       认不出就把侧栏一条条点开"这一手，只有几张轮同一扇页时才有意义（#288/#312）。
       他 2026-10-29 13:19 那份是**单张点生成**——这一手变成"一直在切换对话条、图不回传"，
       所以判据要写在这颗按钮上（谁点的、点了几张），别让链路去猜队列长度。 */
    /* 混编组（他 2026-11-09：2 张豆包图 + 3 张 Muse 图放一个组）：每张卡照它自己的渠道发；
       `batchRun` 必须按渠道分别算 —— 某一家只有 1 张时不能因为整组是 5 张就被当成批量，
       否则豆包/Muse 会走"每张都翻对话"的批量那一手，反而把单张的页翻乱。 */
    var 按渠道 = {};
    fire.forEach(function (n) {
      var c = (n.gen && n.gen.chan) || 'doubao';
      (按渠道[c] || (按渠道[c] = [])).push(n);
    });
    Object.keys(按渠道).forEach(function (c) {
      var arr = 按渠道[c];
      app.genPanel.batchRun = arr.length > 1;
      try {
        arr.forEach(function (n) { app.genPanel.show(n); app.genPanel.send(); });
      } finally { app.genPanel.batchRun = false; }
    });
    app.ui.toast('一键生成：' + fire.length + ' 张一起发出' +
      (skip ? '，' + skip + ' 张没写提示词跳过' : '') +
      (again ? '，' + again + ' 张本来就在生成中没重复点' : '') +
      '（每张照自己的渠道排队，谁先出图谁先回到自己卡片上）');
  };

  /** 编组框上那颗「一键匹配」（用户 2026-10-20：视频编组那一排要三颗 —— 整理 / 一键匹配 / 一键生成）：
      框里每张**视频**卡按自己提示词里的 @名字 连上同名图片节点当参考图 —— 跟面板那颗「匹配素材」
      点亮时是同一份逻辑（AC.matchEnable），只是不经过那块 DOM，改完的文字直接回 node.prompt。
      整批只占一格撤销；一张没匹配上也不拦着别的，最后如实报数（哪张缺哪个名字都念出来）。 */
  Cmd.prototype.matchGroup = function (gid) {
    var app = this.app, doc = app.doc;
    var f = doc.byId(gid);
    if (!f || f.type !== 'frame') return null;
    var vids = doc.members(gid).filter(function (n) { return n.type === 'video' && !n.locked && !n.hidden; });
    if (!vids.length) { app.ui.toast('这个框里没有视频节点：一键匹配只管视频卡', 1); return null; }
    app.history.snapshot();
    var on = 0, wired = 0, miss = [], empty = 0;
    vids.forEach(function (n) {
      if (!String(n.prompt || '').trim()) { empty++; return; }
      var r = AC.matchEnable(app, n, n.prompt, function (t) { n.prompt = t; });
      if (n.matchOn) on++;
      wired += r.wired;
      if (r.miss.length) miss.push(n.name + '（缺 ' + r.miss.join('、') + '）');
    });
    app.history.commit();
    /* 面板正好开着其中一张：让那一排参考图缩略图和开关的亮灭跟着重画 */
    if (app.genPanel && app.genPanel.nodeId) app.genPanel.update();
    this.touch();
    var said = '一键匹配：' + on + '/' + vids.length + ' 张视频卡连上参考图，新连 ' + wired + ' 根线';
    if (empty) said += '；' + empty + ' 张没写提示词跳过';
    if (miss.length) said += '；画布上没有这些图片节点：' + miss.join('、');
    app.ui.toast(said, 1);
    return { on: on, wired: wired, miss: miss, tried: vids.length };
  };

  Cmd.prototype.toggleLock = function (ids) {
    var app = this.app;
    app.history.push();
    ids.forEach(function (id) { var n = app.doc.byId(id); if (n) n.locked = !n.locked; });
    this.touch();
  };

  /* 能直接写进节点几何的那几个键（审计①）：走 setProp 的数值都要过有限数这一闸。
     面板右侧那几个输入框、命令层、反推回写都从这条路进来。 */
  var GEOM_PROPS = { x: 1, y: 1, w: 1, h: 1, baseW: 1, baseH: 1, fontSize: 1, padding: 1, radius: 1, lineHeight: 1 };

  Cmd.prototype.setProp = function (ids, key, value) {
    var app = this.app, changed = false;
    if (GEOM_PROPS[key] && !AC.geomOk(app, '改「' + key + '」那一格', [value])) return;
    ids.forEach(function (id) { var n = app.doc.byId(id); if (n && n[key] !== value) changed = true; });
    if (!changed) return;
    app.history.beginChange();          // 把「修改前」状态压入撤销栈
    ids.forEach(function (id) { var n = app.doc.byId(id); if (n) n[key] = value; });
    if (key === 'text' || key === 'fontSize' || key === 'lineHeight' || key === 'w' || key === 'padding') app.layoutDirty = true;
    this.touch();
  };

  /* ---------------- 连线 ---------------- */

  Cmd.prototype.connect = function (from, to, sideFrom, sideTo) {
    if (from === to) return null;
    var app = this.app;
    app.history.push();          // 必须在加线之前记，否则撤销时这条线还在
    var e = app.doc.addEdge(app.doc.makeEdge(from, to, sideFrom ? { fromSide: sideFrom, toSide: sideTo } : null));
    if (!e) { this.touch(); return null; }
    app.selectedEdges = [e.id];
    app.hotEdges[e.id] = 1;               // 刚连好的这根先替它"露着"，点到画布空白处才收（见 AC.edgeVis）
    app.renderer.flashEdge(e.id);          // 连上了：让这条线画出来闪一下，不弹气泡
    this.touch();
    return e;
  };

  /** 多选共用那两颗 ⊕ 一次连多根（用户 2026-10-23 #292 要的右边那颗、2026-11-07 按截图补的左边那颗）：
      一趟手势 = 每张选中卡各一根。`反` 是从**左边那颗总输入端**起的手，方向掉个头 ——
      落点那一张 → 每张选中卡（右边那颗是 每张选中卡 → 落点）。
      ⚠ **只压一次撤销**：按一次 Ctrl+Z 要把这几根一起撤掉，一根一根压的话他得连按 N 次。
      落点那张卡自己也在选中名单里就跳过它（不连自己），其余照连。 */
  Cmd.prototype.connectMany = function (ids, other, 反) {
    var app = this.app, made = [];
    app.history.push();          // 必须在加线之前记（同 connect：撤销时这些线还不存在）
    for (var i = 0; i < ids.length; i++) {
      if (!ids[i] || ids[i] === other) continue;
      var e = app.doc.addEdge(app.doc.makeEdge(反 ? other : ids[i], 反 ? ids[i] : other));
      if (!e) continue;
      made.push(e.id);
      app.hotEdges[e.id] = 1;    // 刚连好的这几根先替它们"露着"，点到空白处才收（见 AC.edgeVis）
    }
    if (!made.length) { this.touch(); return made; }
    app.selectedEdges = made;
    for (var k = 0; k < made.length; k++) app.renderer.flashEdge(made[k]);
    this.touch();
    return made;
  };

  Cmd.prototype.deleteEdges = function (ids) {
    if (!ids.length) return;
    var app = this.app;
    app.history.push();
    app.doc.removeEdges(ids);
    app.selectedEdges = [];
    this.touch();
  };

  /** 双击连线 = 剪断。线删掉之后形状就没了，所以先把曲线采一遍存给渲染器放动画 */
  Cmd.prototype.cutEdge = function (id) {
    var app = this.app, e = null;
    for (var i = 0; i < app.doc.edges.length; i++) {
      if (app.doc.edges[i].id === id) { e = app.doc.edges[i]; break; }
    }
    if (!e) return false;
    var pts = [], a = app.doc.byId(e.from), b = app.doc.byId(e.to);
    if (a && b) {
      var p = AC.edgePath(a, b);
      for (var j = 0; j <= 32; j++) pts.push(AC.pointOnBezier(p, j / 32));
    }
    app.history.push();
    app.doc.removeEdges([id]);
    app.selectedEdges = [];
    if (pts.length) app.renderer.playCut(pts, AC.edgeWidthFor(a, b, app.camera.scale));
    this.touch();
    return true;
  };

  /** 对齐 / 分布时的"一个单元"：编组是一个整体 —— 选中了框，整组算一个单元（框的外沿就是它的包围盒，
      框四边离成员都是 GROUP_PAD，两个框对齐 = 里面两张卡也对齐）；
      单元是框时，动它要带着组里所有卡片一起动，不然框走了卡片留下（用户 2026-10-21：两个编组要对齐）。 */
  Cmd.prototype.alignUnits = function (ids) {
    var app = this.app, doc = app.doc, sel = {}, out = [], used = {};
    ids.forEach(function (id) { sel[id] = 1; });
    ids.forEach(function (id) {
      var n = doc.byId(id);
      if (!n || used[id]) return;
      if (n.type === 'frame') {
        var mine = [n.id]; used[n.id] = 1;
        doc.members(n.id).forEach(function (m) {
          used[m.id] = 1;
          if (mine.indexOf(m.id) < 0) mine.push(m.id);
        });
        out.push({ ids: mine, x: n.x, y: n.y, w: n.w, h: n.h, frame: n.id });
        return;
      }
      /* 这张卡的框也在选中里 = 它已经是那个单元的一部分，不再单独算一个（否则会跟着对齐两次） */
      if (n.groupId && sel[n.groupId]) { used[id] = 1; return; }
      used[id] = 1;
      out.push({ ids: [n.id], x: n.x, y: n.y, w: n.w, h: n.h, frame: n.groupId || null });
    });
    return out;
  };

  /** 按一批单元整体挪（每个单元带上它组里的卡片）；整组一起走时框和成员同步位移、四周一圈还是 40，
      但单独挪一张没被选中的框里的卡片时要把它那个框撑大，不然卡片压在框外（growBoxesOf 只管撑，不缩）。 */
  Cmd.prototype.shiftUnits = function (units) {
    var app = this.app, doc = app.doc, moved = [];
    units.forEach(function (u) {
      var dx = u.dx || 0, dy = u.dy || 0;
      /* 一个不是数的位移绝不能写进坐标：NaN 一旦落进 n.x，那张卡片从此画不出来（人还在、还能选中），
         而且 growBoxesOf 拿它比大小会把整个编组框一起弄坏。宁可不挪。 */
      if (!dx && !dy) return;
      if (!isFinite(dx) || !isFinite(dy)) return;
      this.moveSet(u.ids).forEach(function (id) {
        var n = doc.byId(id);
        if (!n || n.locked) return;
        n.x = Math.round(n.x + dx);
        n.y = Math.round(n.y + dy);
        if (moved.indexOf(id) < 0) moved.push(id);
      });
    }.bind(this));
    if (moved.length) this.growBoxesOf(moved);
  };

  /** 多选时按包围盒对齐：left / cx / right / top / cy / bottom（编组按整组算一个单元，见 alignUnits） */
  Cmd.prototype.align = function (mode) {
    var app = this.app;
    var units = this.alignUnits(app.selection.ids);
    if (units.length < 2) return;
    var bb = AC.aabb(units.map(function (u) { return { x: u.x, y: u.y, w: u.w, h: u.h }; }));
    if (!bb) return;         // 审计②：这一批的包围盒凑不出来（全是坏数）就不对齐，别拿 null 去减
    units.forEach(function (u) {
      /* ⚠ 两个轴都要先落定：原来横档只写 dx、竖档只写 dy，另一轴留 undefined ——
         下面 `n.y + u.dy` 就是 NaN，整组坐标一起变 NaN，卡片画不出、框也撑坏（growBoxesOf 拿 NaN 比大小会一路污染）。
         表现就是他 2026-10-21 报的「两个编组对齐，其中一个组莫名消失，但那块的卡片还能被框选中标中」。 */
      u.dx = 0; u.dy = 0;
      if (mode === 'left') u.dx = bb.x - u.x;
      else if (mode === 'right') u.dx = (bb.x + bb.w - u.w) - u.x;
      else if (mode === 'cx') u.dx = Math.round(bb.x + (bb.w - u.w) / 2) - u.x;
      else if (mode === 'top') u.dy = bb.y - u.y;
      else if (mode === 'bottom') u.dy = (bb.y + bb.h - u.h) - u.y;
      else if (mode === 'cy') u.dy = Math.round(bb.y + (bb.h - u.h) / 2) - u.y;
      else { u.dx = 0; u.dy = 0; }
    });
    app.history.push();
    this.shiftUnits(units);
    this.touch();
  };

  /** 等间距分布（横向或纵向）。单元同 align：一个编组 = 一个单元，整组一起挪。 */
  Cmd.prototype.distribute = function (axis) {
    var app = this.app;
    var units = this.alignUnits(app.selection.ids).slice().sort(function (a, b) {
      return (axis === 'x' ? a.x - b.x : a.y - b.y);
    });
    if (units.length < 3) return;
    var first = units[0], last = units[units.length - 1];
    var span = axis === 'x' ? (last.x - (first.x + first.w)) : (last.y - (first.y + first.h));
    var used = units.slice(1, -1).reduce(function (s, u) { return s + (axis === 'x' ? u.w : u.h); }, 0);
    var gap = (span - used) / (units.length - 1);
    var cursor = axis === 'x' ? first.x + first.w + gap : first.y + first.h + gap;
    var move = [];
    units.slice(1, -1).forEach(function (u) {
      u.dx = axis === 'x' ? Math.round(cursor) - u.x : 0;
      u.dy = axis === 'x' ? 0 : Math.round(cursor) - u.y;
      cursor += (axis === 'x' ? u.w : u.h) + gap;
      move.push(u);
    });
    app.history.push();
    this.shiftUnits(move);
    this.touch();
  };

  Cmd.prototype.bumpFont = function (ids, factor) {
    var app = this.app;
    ids.forEach(function (id) {
      var n = app.doc.byId(id);
      if (n && !AC.isMedia(n)) this.setProp([id], 'fontSize', AC.clamp(Math.round(n.fontSize * factor), 6, 400));
    }.bind(this));
  };

  /** 把剪贴板里的图取进节点：豆包网页生成 → 复制 → 这里一键回填 */
  Cmd.prototype.pullClipboard = function (node) {
    var app = this.app;
    if (!node || !AC.isMedia(node)) return;
    AC.readClipboardImage().then(function (src) {
      if (!src) { app.ui.toast('剪贴板里没有图片，先在豆包里右键那张图点「复制图片」', 1); return; }
      app.cmd.setMedia(node, src, 'file');     /* 从剪贴板取进来 = 用户导入的，不算画布生成的 */
      app.ui.toast('已把剪贴板的图填进节点');
    }).catch(function (err) {
      app.ui.toast('读剪贴板失败：' + (err.message || err) + '；也可以选中节点后直接按 Ctrl+V', 1);
    });
  };

  Cmd.prototype.fitView = function () {
    var app = this.app;
    var bb = app.doc.contentBounds();
    if (bb) app.camera.fit(bb, 80);
    else {
      /* 空白画布：回到默认档（= 界面上的 100%）并把世界原点摆到视口正中 */
      app.camera.scale = AC.zoomBase();
      app.camera.x = -app.camera.vw / 2 / app.camera.scale;
      app.camera.y = -app.camera.vh / 2 / app.camera.scale;
    }
    this.touch();
  };

  var FOCUS_FILL = 0.5;       /* 聚焦选中：卡片最长那条边占画布这么多（2026-10-21 他定在 50%，中间试过 20% 和"画布 150%"，以这句为准） */
  /* 聚焦选中（用户 2026-10-21 #224 要的功能，快捷键 Ctrl+3；当晚两步口径都改了）：
     ① 先把选中的那几张卡**摆到视口正中**；② 再把画布缩到 **150%** 那一档（界面右下角那个百分比，
     100% = 默认档 AC.zoomBase()）。多选就按那几张的包围盒算中心。
     以前是"卡片最长那条边 = 画布的几成"（20% → 50% 都被他退回来过），现在跟卡片自己的大小无关 ——
     他要的是"每次聚焦都停在同一个放大档"，这样几张不同大小的卡聚焦过去，字和控件看着才一致。
     150% 在 20%~300% 的档位范围内（见 camera.js），所以不会被夹，留着 clamp 只是保险。 */
  Cmd.prototype.focusSelection = function (ids) {
    var app = this.app, cam = app.camera;
    var list = ids || app.selection.ids;
    var bb = list && list.length ? app.doc.boundsOf(list) : null;
    if (!bb || !(bb.w > 0) || !(bb.h > 0)) {
      app.ui.toast('先选中一张卡片（或几张）再按 Ctrl+3 聚焦', 1);
      return false;
    }
    if (!(cam.vw > 80) || !(cam.vh > 80)) return false;   /* 布局还没稳定，等下一帧再聚焦 */
    /* 缩放按"卡片最长那条边 = 画布同方向的 50%"算（跟适应画布同一算法，只是目标不同）；
       夹在 20%~300% 里：横长条卡做不到宽高各占 50%，卡太小也会被 300% 顶住 —— 顶住时仍然把中心对准它。 */
    var s = Math.min(cam.vw * FOCUS_FILL / Math.max(bb.w, 1), cam.vh * FOCUS_FILL / Math.max(bb.h, 1));
    cam.scale = AC.clamp(s, AC.minScale(), AC.maxScale());
    cam.x = bb.x + bb.w / 2 - cam.vw / cam.scale / 2;
    cam.y = bb.y + bb.h / 2 - cam.vh / cam.scale / 2;
    this.touch();
    return true;
  };

  Cmd.prototype.zoomTo = function (target) {
    var app = this.app;
    app.camera.setScale(target, app.camera.vw / 2, app.camera.vh / 2);
    this.touch();
  };

  /* 「回到 100%」回到的是默认档，不一定是 1 倍（默认档 2026-10-19 起 = 0.8235 倍，见 camera.js） */
  Cmd.prototype.actualSize = function () { this.zoomTo(AC.zoomBase()); };

  /* 默认档本身界面上不再提供改的入口 —— 那两项按用户 2026-10-15 的要求删了，底层 AC.setZoomBase 留着换算用 */

  AC.Cmd = Cmd;
})(window.AC = window.AC || {});
